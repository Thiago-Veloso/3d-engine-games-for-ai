import fs from 'node:fs';
import path from 'node:path';

const DAY = 86400e3;
const MEDIA = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4', '.webm': 'video/webm' };
const SKIP_OUT = /^out\/(build\/[^/]+\/site|session)(\/|$)|(^|\/)frames(\/|$)/;

export function createPrints(root, { days = Number(process.env.MOTOR_PRINTS_DAYS || 3), everyHours = 4, log = console.log } = {}) {
  const keptFile = path.join(root, 'design', 'prints-kept.json');
  const games = () => { try { return fs.readdirSync(path.join(root, 'games'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return []; } };
  const readKept = () => { try { return new Set(JSON.parse(fs.readFileSync(keptFile, 'utf8')).kept || []); } catch { return new Set(); } };
  const writeKept = (set) => { fs.mkdirSync(path.dirname(keptFile), { recursive: true }); fs.writeFileSync(keptFile, JSON.stringify({ kept: [...set].sort() }, null, 2) + '\n'); };
  const recKeep = (rel) => { const m = rel.match(/^out\/rec\/([^/]+)\//); return m ? path.join(root, 'out', 'rec', m[1], 'keep') : null; };

  function allowed(rel) {
    if (!MEDIA[path.extname(rel).toLowerCase()] || rel.split('/').some((s) => !s || s === '..' || s.startsWith('.'))) return false;
    if (/^games\/[^/]+\/tasks\/[^/]+\/deliverables\//.test(rel)) return true;
    return rel.startsWith('out/') && !SKIP_OUT.test(rel);
  }

  function walk(dir, rel, out) {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of ents) {
      if (d.name.startsWith('.') || d.isSymbolicLink()) continue;
      const r = rel + '/' + d.name;
      if (d.isDirectory()) { if (!SKIP_OUT.test(r + '/')) walk(path.join(dir, d.name), r, out); }
      else if (d.isFile() && allowed(r)) out.push(r);
    }
  }

  function scan() {
    const files = [];
    for (const g of games()) {
      const tasks = path.join(root, 'games', g, 'tasks');
      let ts = [];
      try { ts = fs.readdirSync(tasks, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch {}
      for (const t of ts) walk(path.join(tasks, t.name, 'deliverables'), `games/${g}/tasks/${t.name}/deliverables`, files);
    }
    walk(path.join(root, 'out'), 'out', files);
    const kept = readKept(), names = games(), now = Date.now(), items = [];
    for (const rel of files) {
      let st;
      try { st = fs.lstatSync(path.join(root, rel)); } catch { continue; }
      if (!st.isFile()) continue;
      let game, task;
      const m = rel.match(/^games\/([^/]+)\/tasks\/([^/]+)\//);
      if (m) { game = m[1]; task = m[2]; } else {
        const segs = rel.split('/').slice(1), first = segs.length > 1 ? segs[0] : '';
        game = names.find((g) => segs.some((s) => (s === g || s.startsWith(g + '-') || s.startsWith(g + '.') || s.startsWith(g + '_')))) || 'out';
        task = first ? 'out/' + (segs[0] === 'build' || segs[0] === 'rec' ? segs.slice(0, 2).join('/') : first) : 'out';
      }
      const isKept = kept.has(rel) || (!!recKeep(rel) && fs.existsSync(recKeep(rel)));
      items.push({ path: rel, game, task, kind: MEDIA[path.extname(rel).toLowerCase()].split('/')[0], bytes: st.size, mtime: st.mtimeMs, kept: isKept, deleteAt: isKept ? null : st.mtimeMs + days * DAY, expired: !isKept && now - st.mtimeMs > days * DAY });
    }
    return items.sort((a, b) => b.mtime - a.mtime);
  }

  function cleanup() {
    const gone = [];
    for (const it of scan()) {
      if (!it.expired) continue;
      const file = path.join(root, it.path);
      try { if (fs.lstatSync(file).isFile() && allowed(it.path)) { fs.unlinkSync(file); gone.push(it.path); } } catch {}
    }
    if (gone.length) log(`prints cleanup: removed ${gone.length} unstarred image/video files older than ${days} days`);
    return gone;
  }

  function keep(rel, on) {
    if (!allowed(rel) || !fs.existsSync(path.join(root, rel))) throw new Error('not a print: ' + rel);
    const set = readKept();
    if (on) set.add(rel); else set.delete(rel);
    writeKept(set);
    const k = recKeep(rel);
    if (k) { if (on) fs.writeFileSync(k, ''); else try { fs.unlinkSync(k); } catch {} }
  }

  function sendFile(req, res, rel, download) {
    const file = path.join(root, rel);
    let st;
    try { st = fs.statSync(file); } catch { res.writeHead(404); return res.end('not found'); }
    const head = { 'Content-Type': MIME_OF(rel), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
    if (download) head['Content-Disposition'] = `attachment; filename="${path.basename(rel).replace(/"/g, '')}"`;
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {
      let a = m[1] ? Number(m[1]) : st.size - Number(m[2]), b = m[1] && m[2] ? Number(m[2]) : st.size - 1;
      a = Math.max(0, a); b = Math.min(st.size - 1, b);
      if (a > b) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { ...head, 'Content-Range': `bytes ${a}-${b}/${st.size}`, 'Content-Length': b - a + 1 });
      return fs.createReadStream(file, { start: a, end: b }).pipe(res);
    }
    res.writeHead(200, { ...head, 'Content-Length': st.size });
    fs.createReadStream(file).pipe(res);
  }
  const MIME_OF = (rel) => MEDIA[path.extname(rel).toLowerCase()];

  const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };

  function route(req, res, p) {
    if (p === '/prints' || p === '/prints/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      fs.createReadStream(path.join(root, 'prints.html')).pipe(res);
      return true;
    }
    if (!p.startsWith('/__prints/')) return false;
    const u = new URL(req.url, 'http://x'), rel = u.searchParams.get('p') || '';
    if (p === '/__prints/list') { json(res, 200, { days, now: Date.now(), items: scan().filter((i) => !i.expired) }); return true; }
    if (p === '/__prints/file') {
      if (!allowed(rel)) { res.writeHead(404); res.end('not found'); return true; }
      sendFile(req, res, rel, u.searchParams.get('dl') === '1');
      return true;
    }
    if (p === '/__prints/keep' && req.method === 'POST') {
      let b = '';
      req.on('data', (d) => { b += d; if (b.length > 1e5) req.destroy(); });
      req.on('end', () => { try { const r = JSON.parse(b); keep(r.path, !!r.keep); json(res, 200, { ok: true }); } catch (err) { json(res, 400, { error: String(err.message || err) }); } });
      return true;
    }
    res.writeHead(404); res.end('not found');
    return true;
  }

  function start() {
    try { cleanup(); } catch (err) { log('prints cleanup failed: ' + err.message); }
    setInterval(() => { try { cleanup(); } catch {} }, everyHours * 3600e3).unref();
  }

  return { route, scan, cleanup, keep, start, days };
}
