import fs from 'node:fs';
import path from 'node:path';

const ENGINE_SCENES = new Set(['sandbox', 'stress', 'bigworld']);
const STATUSES = ['approved', 'needs-work', 'rejected'];
const IMG = /\.(png|jpe?g|webp)$/i;
const NAME = /^[a-z0-9_-]+$/i, ASSET = /^[a-z0-9_-]+(\.[a-z_$][\w$]*)?$/i;

const rel = (root, f) => path.relative(root, f).split(path.sep).join('/');
const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

function splitTop(s) {
  const out = []; let depth = 0, cur = '', q = null;
  for (const ch of s) {
    if (q) { cur += ch; if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { q = ch; cur += ch; continue; }
    if ('([{'.includes(ch)) depth++;
    if (')]}'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

function literal(v) {
  v = v.trim();
  if (/^-?(\d+\.?\d*|\.\d+)(e-?\d+)?$/i.test(v)) return { ok: true, value: Number(v) };
  if (v === 'true' || v === 'false') return { ok: true, value: v === 'true' };
  const m = v.match(/^(['"])(.*)\1$/);
  if (m) return { ok: true, value: m[2] };
  return { ok: false, text: v };
}

function signatureParams(src, start) {
  let i = src.indexOf('(', start), depth = 0, j = i;
  for (; j < src.length; j++) { if (src[j] === '(') depth++; else if (src[j] === ')' && --depth === 0) break; }
  const args = splitTop(src.slice(i + 1, j));
  if (args.length < 2 || !/^kit\b/.test(args[1])) return null;
  const first = args[0].match(/^\{([\s\S]*?)\}\s*(=\s*\{\s*\})?$/);
  if (!first) return { params: [], free: true };
  const params = splitTop(first[1]).map((p) => {
    const [k, ...rest] = p.split('=');
    const key = k.trim().split(':')[0].trim();
    if (!/^[\w$]+$/.test(key)) return null;
    if (!rest.length) return { key };
    const l = literal(rest.join('='));
    return l.ok ? { key, default: l.value } : { key, expr: l.text };
  }).filter(Boolean);
  return { params, free: false };
}

export function listAssets(root, game) {
  const dir = path.join(root, 'games', game, 'assets');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort(); } catch { return []; }
  const out = [];
  for (const f of files) {
    const file = path.join(dir, f), src = fs.readFileSync(file, 'utf8'), stem = f.replace(/\.js$/, '');
    const re = /export\s+(async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g;
    let m;
    const variants = /export\s+const\s+variants\s*=/.test(src);
    while ((m = re.exec(src))) {
      const sig = signatureParams(src, m.index + m[0].length - 1);
      if (!sig) continue;
      const exp = m[2], id = exp === 'build' || exp === 'default' ? stem : `${stem}.${exp}`;
      out.push({ id, file: rel(root, file), export: exp, params: sig.params, variants: exp === 'build' && variants, mtime: mtime(file) });
    }
    if (!out.some((a) => a.file === rel(root, file)) && /export\s+default\s/.test(src)) out.push({ id: stem, file: rel(root, file), export: 'default', params: [], variants: false, mtime: mtime(file) });
  }
  return out;
}

function walk(dir, test, out = [], depth = 0) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (e.name.startsWith('.')) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth < 4) walk(f, test, out, depth + 1); } else if (test(f)) out.push(f);
  }
  return out;
}

function gameThumb(root, game) {
  const g = path.join(root, 'games', game);
  for (const ext of ['png', 'jpg', 'jpeg', 'webp']) { const f = path.join(g, `thumbnail.${ext}`); if (fs.existsSync(f)) return '/' + rel(root, f); }
  const imgs = walk(path.join(g, 'tasks'), (f) => IMG.test(f) && f.includes(`${path.sep}deliverables${path.sep}`));
  let best = null, t = 0;
  for (const f of imgs) { const m = mtime(f); if (m > t) { t = m; best = f; } }
  if (best) return '/' + rel(root, best);
  let own = [];
  try { own = fs.readdirSync(path.join(g, 'reviews', 'thumbs')).filter((f) => f.endsWith('.png')).sort(); } catch {}
  return own.length ? '/' + rel(root, path.join(g, 'reviews', 'thumbs', own[0])) : null;
}

function lightingModules(root, game) {
  const g = path.join(root, 'games', game);
  return walk(g, (f) => f.endsWith('.js') && !f.includes(`${path.sep}tasks${path.sep}`) && !f.includes(`${path.sep}memory${path.sep}`))
    .filter((f) => /export\s+(const|let|(async\s+)?function)\s+viewerLighting\b/.test(fs.readFileSync(f, 'utf8')))
    .map((f) => '/' + rel(root, f));
}

const reviewDir = (root, game) => path.join(root, 'games', game, 'reviews');
const reviewFile = (root, game, asset) => path.join(reviewDir(root, game), `${asset}.json`);
const thumbFile = (root, game, asset) => path.join(reviewDir(root, game), 'thumbs', `${asset}.png`);

function readReview(root, game, asset) {
  try { return JSON.parse(fs.readFileSync(reviewFile(root, game, asset), 'utf8')); } catch { return null; }
}

function writeReview(root, game, asset, r) {
  const f = reviewFile(root, game, asset);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(r, null, 2) + '\n');
  fs.renameSync(tmp, f);
}

function summary(r) {
  const comments = r?.comments || [];
  const open = comments.filter((c) => !c.resolved).length;
  const replies = comments.reduce((s, c) => s + (c.replies || []).filter((x) => x.author !== 'person').length, 0);
  return { status: r?.status || null, comments: comments.length, open, replies, updated: r?.updated || null };
}

function dataUrlPng(s) {
  const m = typeof s === 'string' && s.match(/^data:image\/(png|jpeg);base64,(.+)$/);
  return m ? { ext: m[1] === 'png' ? 'png' : 'jpg', buf: Buffer.from(m[2], 'base64') } : null;
}

export function createStudio(root) {
  const json = (res, code, v) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(v)); };
  const body = (req, max) => new Promise((resolve, reject) => {
    const parts = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > max) { reject(new Error('too large')); req.destroy(); } else parts.push(d); });
    req.on('end', () => resolve(Buffer.concat(parts).toString())); req.on('error', reject);
  });
  const games = () => {
    let names = [];
    try { names = fs.readdirSync(path.join(root, 'games')).filter((d) => NAME.test(d) && fs.existsSync(path.join(root, 'games', d, 'game.js'))); } catch {}
    return names;
  };

  function assetsOf(game) {
    return listAssets(root, game).map((a) => {
      const t = thumbFile(root, game, a.id), tm = mtime(t);
      return { ...a, review: summary(readReview(root, game, a.id)), thumb: tm ? `/${rel(root, t)}?v=${Math.floor(tm)}` : null, thumbStale: !tm || tm < a.mtime };
    });
  }

  function mutate(game, asset, msg) {
    const now = new Date().toISOString(), info = listAssets(root, game).find((a) => a.id === asset);
    if (!info) throw new Error(`unknown asset ${asset}`);
    const r = readReview(root, game, asset) || { game, asset, module: info.file, export: info.export, status: null, statusHistory: [], comments: [] };
    r.comments = r.comments || []; r.statusHistory = r.statusHistory || [];
    if (msg.action === 'status') {
      if (msg.status !== null && !STATUSES.includes(msg.status)) throw new Error('bad status');
      r.status = msg.status; r.statusHistory.push({ status: msg.status, date: now, author: 'person' });
    } else if (msg.action === 'comment') {
      const text = String(msg.text || '').trim(), img = dataUrlPng(msg.crop);
      if (!text && !img) throw new Error('empty comment');
      const n = r.comments.reduce((m, c) => Math.max(m, Number(String(c.id).replace(/\D/g, '')) || 0), 0) + 1, id = `c${n}`;
      const c = { id, date: now, author: 'person', text, resolved: false };
      if (msg.params && typeof msg.params === 'object') c.params = msg.params;
      if (msg.camera && typeof msg.camera === 'object') c.camera = msg.camera;
      if (msg.lighting) c.lighting = String(msg.lighting);
      if (img) {
        const f = path.join(reviewDir(root, game), `${asset}-${id}.${img.ext}`);
        fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, img.buf);
        c.crop = rel(root, f);
        if (msg.area && typeof msg.area === 'object') c.area = msg.area;
      }
      c.replies = [];
      r.comments.push(c);
    } else if (msg.action === 'reply' || msg.action === 'resolve') {
      const c = r.comments.find((x) => x.id === msg.id);
      if (!c) throw new Error('unknown comment');
      if (msg.action === 'reply') { const text = String(msg.text || '').trim(); if (!text) throw new Error('empty reply'); (c.replies = c.replies || []).push({ date: now, author: 'person', text }); }
      else c.resolved = !!msg.resolved;
    } else throw new Error('unknown action');
    r.updated = now;
    writeReview(root, game, asset, r);
    return r;
  }

  return {
    route(req, res, p) {
      if (p === '/studio' || p === '/studio/') {
        fs.readFile(path.join(root, 'studio.html'), (err, b) => {
          if (err) { res.writeHead(404); return res.end('studio.html missing'); }
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(b);
        });
        return true;
      }
      if (!p.startsWith('/__studio/')) return false;
      const q = new URL(req.url, 'http://x').searchParams, game = q.get('game'), asset = q.get('asset');
      try {
        if (p === '/__studio/games' && req.method === 'GET') {
          const all = q.get('all') === '1';
          return json(res, 200, games().filter((g) => all || !ENGINE_SCENES.has(g)).map((g) => {
            const list = listAssets(root, g), sums = list.map((a) => summary(readReview(root, g, a.id)));
            const count = (s) => sums.filter((x) => x.status === s).length;
            return { name: g, thumb: gameThumb(root, g), assets: list.length, approved: count('approved'), needsWork: count('needs-work'), rejected: count('rejected'), open: sums.reduce((s, x) => s + x.open, 0) };
          })), true;
        }
        if (!game || !NAME.test(game) || !games().includes(game)) return json(res, 404, { error: 'unknown game' }), true;
        if (p === '/__studio/assets' && req.method === 'GET') return json(res, 200, { game, assets: assetsOf(game), lighting: lightingModules(root, game) }), true;
        if (!asset || !ASSET.test(asset)) return json(res, 400, { error: 'bad asset' }), true;
        if (p === '/__studio/review' && req.method === 'GET') {
          const info = listAssets(root, game).find((a) => a.id === asset);
          return json(res, info ? 200 : 404, info ? { asset: info, review: readReview(root, game, asset) } : { error: 'unknown asset' }), true;
        }
        if (p === '/__studio/review' && req.method === 'POST') {
          body(req, 20e6).then((b) => json(res, 200, mutate(game, asset, JSON.parse(b)))).catch((e) => json(res, 400, { error: String(e.message || e) }));
          return true;
        }
        if (p === '/__studio/thumb' && req.method === 'POST') {
          body(req, 4e6).then((b) => {
            const img = dataUrlPng(b.trim());
            if (!img || img.ext !== 'png') throw new Error('expected a PNG data url');
            const f = thumbFile(root, game, asset);
            fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, img.buf);
            json(res, 200, { thumb: `/${rel(root, f)}?v=${Date.now()}` });
          }).catch((e) => json(res, 400, { error: String(e.message || e) }));
          return true;
        }
      } catch (e) { json(res, 500, { error: String(e.message || e) }); return true; }
      json(res, 404, { error: 'not found' });
      return true;
    },
  };
}
