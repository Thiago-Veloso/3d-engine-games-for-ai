import fs from 'node:fs';
import path from 'node:path';
import { decodePng } from './png.mjs';
import { muxWebm, player } from './webm.mjs';
import { ApngWriter, Flicker, Sheet, magnify, writePng } from './video.mjs';

const HOUR = 3600e3;
const rel = (p) => path.relative(process.cwd(), p);
export const recRoot = (root, dir) => path.resolve(typeof dir === 'string' ? dir : process.env.MOTOR_REC_DIR || path.join(root, 'out', 'rec'));
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
const sizeOf = (p) => { const s = fs.statSync(p); return s.isDirectory() ? fs.readdirSync(p).reduce((n, f) => n + sizeOf(path.join(p, f)), 0) : s.size; };
const newest = (p) => { const s = fs.statSync(p); return s.isDirectory() ? fs.readdirSync(p).reduce((m, f) => Math.max(m, newest(path.join(p, f))), s.mtimeMs) : s.mtimeMs; };

export function listRec(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => !f.startsWith('.')).map((name) => {
    const p = path.join(dir, name);
    return { name, path: p, bytes: sizeOf(p), at: newest(p), kept: fs.existsSync(path.join(p, 'keep')) };
  }).sort((a, b) => a.at - b.at);
}

export function cleanRec(dir, { hours = Number(process.env.MOTOR_REC_HOURS || 24), capGB = Number(process.env.MOTOR_REC_GB || 2), now = Date.now() } = {}) {
  const removed = [], rm = (r, why) => { fs.rmSync(r.path, { recursive: true, force: true }); removed.push(`${r.name} (${why})`); };
  let list = listRec(dir);
  for (const r of list) {
    const frames = path.join(r.path, 'frames');
    if (fs.existsSync(frames) && now - newest(frames) > HOUR) fs.rmSync(frames, { recursive: true, force: true });
  }
  list = listRec(dir);
  for (const r of list) if (!r.kept && now - r.at > hours * HOUR) rm(r, 'older than ' + hours + ' h');
  list = listRec(dir);
  let total = list.reduce((n, r) => n + r.bytes, 0);
  for (const r of list) {
    if (total <= capGB * 1073741824) break;
    if (r.kept || now - r.at < 0.5 * HOUR) continue;
    rm(r, 'over the ' + capGB + ' GB cap'); total -= r.bytes;
  }
  return { dir, removed, recordings: listRec(dir).length, MB: +(total / 1048576).toFixed(1), overCap: total > capGB * 1073741824 };
}

export function saveUpload(req, res, dir) {
  let meta = {};
  try { meta = JSON.parse(decodeURIComponent(req.headers['x-motor-meta'] || '%7B%7D')); } catch {}
  const name = 'live-' + String(meta.game || 'page').replace(/[^\w-]/g, '') + '-' + stamp(), p = path.join(dir, name);
  fs.mkdirSync(p, { recursive: true });
  const file = path.join(p, /mp4/.test(req.headers['content-type'] || '') ? 'video.mp4' : 'video.webm'), out = fs.createWriteStream(file);
  req.pipe(out);
  out.on('finish', () => {
    fs.writeFileSync(path.join(p, 'meta.json'), JSON.stringify({ ...meta, bytes: fs.statSync(file).size }, null, 2));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ name, path: path.relative(process.cwd(), file) }));
    console.log('recording saved: ' + file);
  });
  out.on('error', () => { res.writeHead(500); res.end(); });
}

const lerp = (a, b, t) => a + (b - a) * t;
const vec = (s) => String(s).split(',').map(Number);
export function cameraPlan(args, seconds, jsonArg) {
  if (args.orbit) {
    const c = vec(args.orbit), cam = args.cam ? vec(args.cam) : null;
    const radius = Number(args.radius) || (cam ? Math.hypot(cam[0] - c[0], cam[2] - c[2]) : 6), height = args.height !== undefined ? Number(args.height) : cam ? cam[1] - c[1] : 1.5;
    const a0 = cam ? Math.atan2(cam[0] - c[0], cam[2] - c[2]) : 0, sweep = (Number(args.degrees ?? 360) * Math.PI) / 180;
    return { moving: true, at: (t) => { const a = a0 + sweep * (t / seconds); return { position: [c[0] + Math.sin(a) * radius, c[1] + height, c[2] + Math.cos(a) * radius], target: c }; } };
  }
  if (args.path) {
    const keys = jsonArg(args.path).map((k, i, all) => ({ ...k, t: k.t ?? (all.length > 1 ? (i * seconds) / (all.length - 1) : 0) })).sort((a, b) => a.t - b.t);
    return { moving: keys.length > 1, at: (t) => {
      let j = 0; while (j < keys.length - 2 && t > keys[j + 1].t) j++;
      const a = keys[j], b = keys[Math.min(j + 1, keys.length - 1)], f = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
      const out = { position: a.position.map((v, k) => lerp(v, b.position[k], f)) };
      if (a.target) out.target = a.target.map((v, k) => lerp(v, (b.target || a.target)[k], f));
      else { let dy = (b.yaw ?? a.yaw ?? 0) - (a.yaw ?? 0); dy -= 360 * Math.round(dy / 360); out.yaw = (a.yaw ?? 0) + dy * f; out.pitch = lerp(a.pitch ?? 0, b.pitch ?? a.pitch ?? 0, f); }
      return out;
    } };
  }
  if (args.cam) {
    const v = vec(args.cam), fixed = { position: v.slice(0, 3) };
    if (args.look) fixed.target = vec(args.look); else if (v.length >= 5) { fixed.yaw = v[3]; fixed.pitch = v[4]; }
    return { moving: false, at: () => fixed };
  }
  return { moving: false, at: () => null };
}

function outputs(dir, { frames, fps, motion, magnifyBy, sheetCount, apng = true }) {
  return {
    apng: apng ? new ApngWriter(path.join(dir, 'video.png'), fps) : null,
    flicker: new Flicker({ motion }),
    sheet: null, frames, fps, m: magnifyBy, sheetCount,
    add(i, img, t, mv = null) {
      const big = magnify(img, this.m);
      if (this.apng) this.apng.add(big);
      this.flicker.add(img, mv);
      if (!this.sheet) this.sheet = new Sheet(this.frames, this.sheetCount, big.width, big.height);
      this.sheet.add(i, big, `#${i} ${t.toFixed(3)} s`);
    },
    finish(toCss) {
      const a = this.apng ? this.apng.close() : null, { map, stats } = this.flicker.result({ toCss });
      writePng(path.join(dir, 'flicker.png'), magnify(map, this.m));
      writePng(path.join(dir, 'sheet.png'), this.sheet.image());
      return { apng: a, stats };
    },
  };
}

export async function recordCommand(root, args, h) {
  const dir = recRoot(root, args['rec-dir']);
  fs.mkdirSync(dir, { recursive: true });
  if (args.list) { const l = listRec(dir); return console.log(JSON.stringify(l.map((r) => ({ name: r.name, MB: +(r.bytes / 1048576).toFixed(1), hoursAgo: +((Date.now() - r.at) / HOUR).toFixed(1), kept: r.kept })), null, 2)); }
  if (args.clean) {
    if (typeof args.clean === 'string') { const p = path.join(dir, path.basename(args.clean)); if (!fs.existsSync(p)) throw new Error('no recording ' + args.clean); fs.rmSync(p, { recursive: true, force: true }); console.log(JSON.stringify({ removed: args.clean }, null, 2)); }
    return console.log(JSON.stringify(cleanRec(dir), null, 2));
  }
  if (typeof args.keep === 'string' && !args.game && !args.asset && !args.analyze) {
    const p = path.join(dir, path.basename(args.keep)); if (!fs.existsSync(p)) throw new Error('no recording ' + args.keep);
    fs.writeFileSync(path.join(p, 'keep'), new Date().toISOString()); return console.log(JSON.stringify({ kept: args.keep }, null, 2));
  }
  const cleaned = cleanRec(dir);
  if (cleaned.removed.length) console.error('rec cleanup: removed ' + cleaned.removed.join(', '));
  if (args.analyze) return analyze(root, dir, args, h);

  const fps = Number(args.fps || 60), seconds = Number(args.seconds || 2), N = Math.max(2, Math.round(seconds * fps));
  const [w, hh] = String(args.size || '1280x720').split('x').map(Number), dpr = Number(args.dpr) > 0 ? Number(args.dpr) : 1;
  if (w > 1920 || hh > 1080 || dpr > 2) throw new Error('--size is at most 1920x1080 and --dpr at most 2');
  const plan = cameraPlan(args, seconds, h.jsonArg), crop0 = args.crop ? vec(args.crop) : null;
  const subject = args.asset ? String(args.asset).replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '') : h.need('game');
  const name = typeof args.name === 'string' ? args.name.replace(/[^\w.-]/g, '-') : `${subject}-${stamp()}`, out = path.join(dir, name);
  fs.mkdirSync(out, { recursive: true });
  if (args.keep) fs.writeFileSync(path.join(out, 'keep'), new Date().toISOString());
  const q = new URLSearchParams({ game: args.game && args.game !== true ? args.game : 'sandbox', q: args.q || 'high', hud: '0', timing: '1' });
  if (args.rt) q.set('rt', args.rt === true ? '1' : String(args.rt));
  if (args.time) q.set('time', args.time);
  if (args.debug) q.set('debug', args.debug);
  if (typeof args.query === 'string') for (const [k, v] of new URLSearchParams(args.query)) q.set(k, v);
  let url = '/?' + q;
  if (args.asset) { q.set('asset', args.asset); q.set('params', args.params || '{}'); url = '/view.html?' + q; }
  const t0 = Date.now();
  let report;
  await h.withPage(url, { width: w, height: hh, dpr }, async (page) => {
    await h.readyPage(page);
    if (args.env) await page.evaluate(`window.engine.setEnv(${args.env})`);
    if (args.before) await page.evaluate(`(async () => { const engine = window.engine.engine, scene = engine.scene; ${args.before} })()`);
    const first = plan.at(0);
    if (first) await page.evaluate(`window.engine.setCamera(${JSON.stringify({ ...first, mode: 'fly' })})`);
    await page.evaluate('window.engine.idle(6)', { timeout: 600000 });
    const info = await page.evaluate(`import('/engine/debug/video.js').then((m) => m.begin(window.engine.engine, { drive: ${!!first}, encode: ${args.webm === 'false' ? null : JSON.stringify({ fps, mbps: Number(args.mbps) || 0 })} }))`);
    const crop = crop0 ? crop0.map((v) => Math.round(v * info.scale)) : null;
    const m = Number(args.magnify) || (crop ? Math.max(1, Math.floor(960 / crop[2])) : 1);
    const motion = args.motion ? args.motion !== 'off' : plan.moving;
    const o = outputs(out, { frames: N, fps, motion, magnifyBy: m, sheetCount: Number(args.sheet || 8), apng: !!args.apng && args.apng !== 'false' });
    let source = null, ended = null;
    const dt = 1 / fps;
    try {
      for (let i = 0; i < N; i++) {
        const cam = plan.at(i * dt);
        const f = await page.evaluate(`import('/engine/debug/video.js').then((m) => m.frame(window.engine.engine, ${JSON.stringify({ dt, camera: cam, crop, frozen: !!args.frozen, motion: motion && args.motion !== 'blocks' })}))`, { timeout: 120000 });
        const mv = f.mv && i > 0 ? new Int16Array(Uint8Array.from(Buffer.from(f.mv, 'base64')).buffer) : null;
        if (f.motion) source = f.motion;
        o.add(i, decodePng(Buffer.from(f.png.split(',')[1], 'base64')), i * dt, mv);
        if (i % 30 === 29) console.error(`frame ${i + 1}/${N}`);
      }
    } finally { ended = await page.evaluate(`import('/engine/debug/video.js').then((m) => m.end(window.engine.engine))`, { timeout: 300000 }).catch((err) => ({ error: String(err.message || err) })); }
    let webm = null;
    if (ended?.video) {
      const v = ended.video, buf = muxWebm({ ...v, data: Buffer.from(v.data, 'base64') });
      fs.writeFileSync(path.join(out, 'video.webm'), buf); fs.writeFileSync(path.join(out, 'player.html'), player('video.webm', fps));
      webm = { MB: +(buf.length / 1048576).toFixed(2), codec: v.codec, mbps: +(v.bitrate / 1e6).toFixed(1) };
    } else if (ended?.error) console.error('video not encoded: ' + ended.error);
    const s = info.scale, ox = crop ? crop[0] : 0, oy = crop ? crop[1] : 0;
    const toCss = (b) => ({ x: Math.round((b.x + ox) / s), y: Math.round((b.y + oy) / s), w: Math.round(b.w / s), h: Math.round(b.h / s), crop: [Math.round((b.x + ox) / s - b.w / s), Math.round((b.y + oy) / s - b.h / s), Math.round(b.w * 3 / s), Math.round(b.h * 3 / s)].join(',') });
    const r = o.finish(toCss), { perFrame, ...stats } = r.stats;
    report = { name, dir: rel(out), video: webm ? rel(path.join(out, 'player.html')) : null, webm, apng: r.apng ? rel(path.join(out, 'video.png')) : null, sheet: rel(path.join(out, 'sheet.png')), flicker: rel(path.join(out, 'flicker.png')),
      frames: N, fps, seconds, size: [info.width, info.height], crop: crop0, magnify: m, camera: first ? (plan.moving ? 'moving' : 'still') : 'game', frozen: !!args.frozen, url,
      ...stats, motionSource: stats.motionCompensated === 'motion vectors' ? source : undefined, perFrame, apngMB: r.apng?.MB ?? null, kept: !!args.keep, ms: Date.now() - t0 };
  }, { mutates: true });
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  const { perFrame, ...brief } = report;
  console.log(JSON.stringify(brief, null, 2));
}

async function analyze(root, dir, args, h) {
  let file = path.resolve(String(args.analyze));
  if (!fs.existsSync(file)) file = path.join(dir, String(args.analyze));
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) { const v = fs.readdirSync(file).find((f) => /^video\.(webm|mp4|mov)$/.test(f)); if (!v) throw new Error('no video in ' + file); file = path.join(file, v); }
  if (!fs.existsSync(file)) throw new Error('no such recording: ' + args.analyze);
  const out = path.dirname(file).startsWith(dir + path.sep) ? path.dirname(file) : path.join(dir, 'analyze-' + path.basename(file).replace(/\W+/g, '-') + '-' + stamp());
  fs.mkdirSync(out, { recursive: true });
  if (args.keep) fs.writeFileSync(path.join(out, 'keep'), new Date().toISOString());
  const routes = (req, res, p) => {
    if (p === '/__recfile') { res.writeHead(200, { 'Content-Type': /mp4|mov/.test(file) ? 'video/mp4' : 'video/webm', 'Content-Length': fs.statSync(file).size }); fs.createReadStream(file).pipe(res); return true; }
    if (p === '/__recpage') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><body style="margin:0;background:#000">'); return true; }
    return false;
  };
  const crop = args.crop ? vec(args.crop) : null, t0 = Date.now();
  const page = await h.rawPage(routes, '/__recpage');
  let report;
  try {
    const meta = await page.evaluate(`(async () => {
      const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.src = '/__recfile'; document.body.appendChild(v);
      await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('the browser cannot decode this video')); });
      const crop = ${JSON.stringify(crop)}, c = document.createElement('canvas'), W = crop ? crop[2] : v.videoWidth, H = crop ? crop[3] : v.videoHeight;
      c.width = W; c.height = H; const g = c.getContext('2d');
      const q = window.__rec = { frames: [], done: false, last: -1 };
      v.playbackRate = ${Number(args.rate || 0.25)};
      const grab = (now, md) => {
        if (md.mediaTime !== q.last) { q.last = md.mediaTime; if (crop) g.drawImage(v, crop[0], crop[1], W, H, 0, 0, W, H); else g.drawImage(v, 0, 0); q.frames.push({ t: md.mediaTime, png: c.toDataURL('image/png') }); if (q.frames.length > 24) v.pause(); }
        if (!v.ended) v.requestVideoFrameCallback(grab);
      };
      v.onended = () => { q.done = true; };
      window.__take = () => { const f = q.frames.splice(0, 4); if (q.frames.length < 8 && v.paused && !v.ended) v.play(); return { f, done: q.done && !q.frames.length }; };
      v.requestVideoFrameCallback(grab); await v.play();
      return { width: v.videoWidth, height: v.videoHeight };
    })()`);
    const m = Number(args.magnify) || (crop ? Math.max(1, Math.floor(960 / crop[2])) : 1);
    const o = outputs(out, { frames: 1, fps: 60, motion: args.motion ? args.motion !== 'off' : true, magnifyBy: m, sheetCount: Number(args.sheet || 8), apng: false });
    const imgs = [];
    const tmp = path.join(out, 'frames'); fs.mkdirSync(tmp, { recursive: true });
    for (let n = 0; ; ) {
      const r = await page.evaluate('window.__take()');
      for (const f of r.f) { const b = Buffer.from(f.png.split(',')[1], 'base64'); fs.writeFileSync(path.join(tmp, String(n).padStart(5, '0') + '.png'), b); imgs.push(f.t); n++; }
      if (r.done) break;
      if (!r.f.length) await new Promise((ok) => setTimeout(ok, 30));
    }
    o.frames = imgs.length;
    imgs.forEach((t, i) => o.add(i, decodePng(fs.readFileSync(path.join(tmp, String(i).padStart(5, '0') + '.png'))), t - imgs[0]));
    fs.rmSync(tmp, { recursive: true, force: true });
    const ox = crop ? crop[0] : 0, oy = crop ? crop[1] : 0;
    const toCss = (b) => ({ x: b.x + ox, y: b.y + oy, w: b.w, h: b.h });
    const r = o.finish(toCss), { perFrame, ...stats } = r.stats, gaps = imgs.slice(1).map((t, i) => t - imgs[i]).sort((a, b) => a - b), step = gaps[gaps.length >> 1] || 0;
    report = { source: rel(file), dir: rel(out), sheet: rel(path.join(out, 'sheet.png')), flicker: rel(path.join(out, 'flicker.png')), frames: imgs.length, seconds: +((imgs[imgs.length - 1] || 0) - (imgs[0] || 0)).toFixed(2),
      fps: step ? Math.round(1 / step) : null, likelyDropped: step ? gaps.filter((g) => g > step * 1.5).length : null, size: [meta.width, meta.height], crop, magnify: m, ...stats, perFrame, ms: Date.now() - t0 };
  } finally { await page.close(); }
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  const { perFrame, ...brief } = report;
  console.log(JSON.stringify(brief, null, 2));
}
