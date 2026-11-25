import { DEG, m4 } from '../core/math.js';

let rec = null;

const READ_WGSL = `
struct P { n: vec4u, s: vec4f };
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> out: array<vec2f>;
@group(0) @binding(2) var<uniform> p: P;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= p.n.x || g.y >= p.n.y) { return; }
  let d = vec2f(textureDimensions(src));
  let t = vec2i(clamp(vec2f(f32(g.x + p.n.z) + 0.5, f32(g.y + p.n.w) + 0.5) * p.s.xy, vec2f(0.0), d - 1.0));
  out[g.y * p.n.x + g.x] = textureLoad(src, t, 0).xy;
}`;

async function readField(e, tex, rect) {
  const d = e.renderer.device, [x0, y0, w, h] = rect, bytes = w * h * 8;
  if (!rec.reader) {
    const layout = d.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } }] });
    rec.reader = { layout, pipe: d.createComputePipeline({ layout: d.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module: d.createShaderModule({ code: READ_WGSL }), entryPoint: 'main' } }),
      out: d.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }), read: d.createBuffer({ size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }),
      uni: d.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }) };
  }
  const r = rec.reader, u = new ArrayBuffer(32);
  new Uint32Array(u, 0, 4).set([w, h, x0, y0]); new Float32Array(u, 16, 4).set([tex.width / e.canvas.width, tex.height / e.canvas.height, 0, 0]);
  d.queue.writeBuffer(r.uni, 0, u);
  const bg = d.createBindGroup({ layout: r.layout, entries: [{ binding: 0, resource: tex.createView() }, { binding: 1, resource: { buffer: r.out } }, { binding: 2, resource: { buffer: r.uni } }] });
  const enc = d.createCommandEncoder(), pass = enc.beginComputePass();
  pass.setPipeline(r.pipe); pass.setBindGroup(0, bg); pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); pass.end();
  enc.copyBufferToBuffer(r.out, 0, r.read, 0, bytes);
  d.queue.submit([enc.finish()]);
  await r.read.mapAsync(GPUMapMode.READ);
  const f = new Float32Array(r.read.getMappedRange().slice(0));
  r.read.unmap();
  return f;
}

const snapCam = (c) => ({ position: c.position.slice(), yaw: c.yaw, pitch: c.pitch, roll: c.roll, fov: c.fov, zoom: c.zoom, near: c.near, far: c.far, projection: c.projection, orthoSize: c.orthoSize });

async function motionField(e, rect) {
  const R = e.renderer, W = e.canvas.width, H = e.canvas.height, [x0, y0, w, h] = rect, mv = new Int16Array(w * h * 2), cam = e.camera;
  const prev = rec.prevCam, cur = snapCam(cam);
  rec.prevCam = cur;
  if (R.velTex) {
    const f = await readField(e, R.velTex, rect);
    for (let i = 0; i < w * h; i++) { mv[i * 2] = Math.round(f[i * 2] * W * 8); mv[i * 2 + 1] = Math.round(f[i * 2 + 1] * H * 8); }
    rec.source = 'velocity buffer';
    return mv;
  }
  if (!R.linDepth || !prev) { rec.source = R.linDepth ? 'depth and camera' : null; return R.linDepth ? mv : null; }
  const f = await readField(e, R.linDepth, rect), aspect = W / H, Cam = cam.constructor;
  const P = Object.assign(new Cam(), prev, { position: prev.position.slice() }), C = Object.assign(new Cam(), cur, { position: cur.position.slice() });
  const inv = m4.invert(C.matrix(aspect)), M = P.matrix(aspect), fw = C.forward(), o = [0, 1, 2].map((k) => cur.position[k] - prev.position[k]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, cx = x0 + x + 0.5, cy = y0 + y + 0.5, nx = (cx / W) * 2 - 1, ny = 1 - (cy / H) * 2;
    const iw = inv[3] * nx + inv[7] * ny + inv[15];
    const ax = (inv[0] * nx + inv[4] * ny + inv[12]) / iw, ay = (inv[1] * nx + inv[5] * ny + inv[13]) / iw, az = (inv[2] * nx + inv[6] * ny + inv[14]) / iw;
    let z = f[i * 2]; const far = !(z > 0 && z < 1e5);
    const along = ax * fw[0] + ay * fw[1] + az * fw[2], t = (far ? 1e7 : z) / along;
    const qx = ax * t + (far ? 0 : o[0]), qy = ay * t + (far ? 0 : o[1]), qz = az * t + (far ? 0 : o[2]);
    const cw = M[3] * qx + M[7] * qy + M[11] * qz + M[15];
    if (cw <= 1e-6) continue;
    const px = ((M[0] * qx + M[4] * qy + M[8] * qz + M[12]) / cw + 1) * 0.5 * W, py = (1 - (M[1] * qx + M[5] * qy + M[9] * qz + M[13]) / cw) * 0.5 * H;
    mv[i * 2] = Math.max(-32000, Math.min(32000, Math.round((cx - px) * 8))); mv[i * 2 + 1] = Math.max(-32000, Math.min(32000, Math.round((cy - py) * 8)));
  }
  rec.source = 'depth and camera';
  return mv;
}

const b64 = (bytes) => new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.readAsDataURL(new Blob([bytes])); });

export function begin(e, { drive = false, encode = null } = {}) {
  rec = { running: e.running, player: e.player.enabled, drive, cv: null, encode, encoder: null, chunks: [], index: 0, error: null, prevCam: null, source: null };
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

async function startEncoder(w, h) {
  const { fps, mbps } = rec.encode, bitrate = Math.round((mbps || (w * h * fps * 0.25) / 1e6) * 1e6);
  for (const [codec, id] of [['vp09.00.41.08', 'V_VP9'], ['vp8', 'V_VP8']]) {
    const config = { codec, width: w, height: h, bitrate, framerate: fps, latencyMode: 'quality' };
    if (!(await VideoEncoder.isConfigSupported(config)).supported) continue;
    rec.encoder = new VideoEncoder({ output: (chunk) => { const b = new Uint8Array(chunk.byteLength); chunk.copyTo(b); rec.chunks.push({ key: chunk.type === 'key', t: chunk.timestamp, b }); }, error: (err) => { rec.error = String(err); } });
    rec.encoder.configure(config);
    rec.codec = id; rec.bitrate = bitrate;
    return;
  }
  rec.error = 'no VP9 or VP8 encoder in this browser';
}

export async function frame(e, { dt = 1 / 60, camera = null, crop = null, frozen = false, motion = false } = {}) {
  if (camera) place(e, camera);
  if (frozen) e.render(); else e.frame(dt);
  const rect = crop || [0, 0, e.canvas.width, e.canvas.height];
  if (!rec.cv) { rec.cv = document.createElement('canvas'); rec.cv.width = rect[2]; rec.cv.height = rect[3]; }
  rec.cv.getContext('2d').drawImage(e.canvas, rect[0], rect[1], rect[2], rect[3], 0, 0, rect[2], rect[3]);
  if (rec.encode && !rec.encoder && !rec.error && typeof VideoEncoder !== 'undefined') await startEncoder(rect[2], rect[3]);
  if (rec.encoder && !rec.error) {
    const us = 1e6 / rec.encode.fps, vf = new VideoFrame(rec.cv, { timestamp: Math.round(rec.index * us), duration: Math.round(us) });
    rec.encoder.encode(vf, { keyFrame: rec.index % rec.encode.fps === 0 }); vf.close();
    while (rec.encoder.encodeQueueSize > 8) await new Promise((ok) => setTimeout(ok, 5));
  }
  rec.index++;
  const png = rec.cv.toDataURL('image/png'), mv = motion ? await motionField(e, rect) : null;
  return { png, mv: mv ? await b64(mv.buffer) : null, motion: motion ? rec.source : null };
}

export async function end(e) {
  if (!rec) return null;
  let video = null;
  if (rec.encoder && !rec.error) {
    await rec.encoder.flush(); rec.encoder.close();
    const all = new Uint8Array(rec.chunks.reduce((n, c) => n + c.b.length, 0));
    let o = 0; for (const c of rec.chunks) { all.set(c.b, o); o += c.b.length; }
    video = { codec: rec.codec, bitrate: rec.bitrate, width: rec.cv.width, height: rec.cv.height, fps: rec.encode.fps, frames: rec.chunks.map((c) => ({ key: c.key, t: c.t, n: c.b.length })), data: await b64(all) };
  }
  const error = rec.error;
  e.running = rec.running;
  if (rec.drive) e.player.enabled = rec.player;
  if (rec.reader) { rec.reader.out.destroy(); rec.reader.read.destroy(); rec.reader.uni.destroy(); }
  rec = null;
  return { video, error };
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
