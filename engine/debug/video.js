import { DEG } from '../core/math.js';

let rec = null;

export function begin(e, { drive = false } = {}) {
  rec = { running: e.running, player: e.player.enabled, drive, crop: null };
  e.running = false;
  if (drive) { e.player.enabled = false; e.player.mode = 'fly'; }
  return { width: e.canvas.width, height: e.canvas.height, css: [innerWidth, innerHeight], scale: e.canvas.width / innerWidth };
}

function place(e, cam) {
  const c = e.camera;
  if (cam.position) c.position = cam.position.slice();
  if (cam.target) c.lookAt(cam.target);
  else { if (cam.yaw !== undefined) c.yaw = cam.yaw * DEG; if (cam.pitch !== undefined) c.pitch = cam.pitch * DEG; }
}

export function frame(e, { dt = 1 / 60, camera = null, crop = null, frozen = false } = {}) {
  if (camera) place(e, camera);
  if (frozen) e.render(); else e.frame(dt);
  if (!crop) return e.canvas.toDataURL('image/png');
  if (!rec.crop) { rec.crop = document.createElement('canvas'); rec.crop.width = crop[2]; rec.crop.height = crop[3]; }
  const g = rec.crop.getContext('2d');
  g.drawImage(e.canvas, crop[0], crop[1], crop[2], crop[3], 0, 0, crop[2], crop[3]);
  return rec.crop.toDataURL('image/png');
}

export function end(e) {
  if (!rec) return;
  e.running = rec.running;
  if (rec.drive) e.player.enabled = rec.player;
  rec = null;
}

const TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4;codecs=avc1', 'video/mp4'];

export function installLiveRecorder(e) {
  if (e.liveRecorder || typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) return;
  const live = (e.liveRecorder = { media: null, chunks: [], t0: 0, el: null, timer: 0, toggle: () => (live.media ? stop() : start()) });
  const show = (text, color = '#fff') => {
    if (!live.el) { live.el = document.createElement('div'); live.el.style.cssText = 'position:fixed;top:10px;right:10px;z-index:99;pointer-events:none;font:13px system-ui;padding:5px 9px;border-radius:4px;background:rgba(0,0,0,.6);white-space:pre'; document.body.appendChild(live.el); }
    live.el.style.display = text ? '' : 'none'; live.el.textContent = text; live.el.style.color = color;
  };
  const start = () => {
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t)), c = e.canvas;
    const media = new MediaRecorder(c.captureStream(60), { mimeType: type, videoBitsPerSecond: Math.min(80e6, Math.round(c.width * c.height * 60 * 0.4)) });
    live.chunks = []; live.media = media; live.t0 = performance.now();
    live.meta = { game: e.gameName || null, page: location.pathname + location.search, quality: e.renderer?.qualityName, rayTracing: e.renderer?.rayTracingState?.() ?? null, size: [c.width, c.height],
      camera: { position: e.camera.position.map((v) => +v.toFixed(3)), yaw: +(e.camera.yaw / DEG).toFixed(2), pitch: +(e.camera.pitch / DEG).toFixed(2) }, time: e.env?.time ?? null, type, userAgent: navigator.userAgent, started: new Date().toISOString() };
    media.ondataavailable = (ev) => { if (ev.data.size) live.chunks.push(ev.data); };
    media.onstop = () => upload(new Blob(live.chunks, { type }), { ...live.meta, seconds: +((performance.now() - live.t0) / 1000).toFixed(2) });
    media.start(1000);
    live.timer = setInterval(() => show('● REC ' + ((performance.now() - live.t0) / 1000).toFixed(1) + ' s', '#ff6b6b'), 100);
  };
  const stop = () => { clearInterval(live.timer); live.media.stop(); live.media = null; show('saving...'); };
  const upload = async (blob, meta) => {
    try {
      const r = await fetch('/__rec', { method: 'POST', body: blob, headers: { 'Content-Type': meta.type, 'X-Motor-Meta': encodeURIComponent(JSON.stringify(meta)) } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      show('saved ' + j.path + '\n' + (blob.size / 1048576).toFixed(1) + ' MB, ' + meta.seconds + ' s');
    } catch {
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'motor-rec-' + Date.now() + (meta.type.includes('mp4') ? '.mp4' : '.webm'); a.click();
      show('the server did not take it: downloaded instead');
    }
    setTimeout(() => { if (!live.media) show(''); }, 5000);
  };
  addEventListener('keydown', (ev) => {
    const d = e.debugKeys, k = !d ? null : 'record' in d ? d.record : 'KeyC';
    if (!k || ev.code !== k || ev.repeat || e.input?.boundKeys?.has(ev.code) || /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target?.tagName)) return;
    live.toggle();
  });
}
