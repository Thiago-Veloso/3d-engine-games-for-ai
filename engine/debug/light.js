import { LIGHT_BINS, LIGHT_MIN_EV, LIGHT_STEP } from '../render/lightstats.js';
import { CANDELA_PER_UNIT } from '../render/exposure.js';

export const LIGHT_DEFAULTS = { clip: 250, crush: 6, neutral: 0.15, maxClipped: 2, maxCrushed: 5, maxBlack: 50, maxCast: 0.025, minNeutral: 1, maxNaN: 0 };

const LIN = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const uv = (r, g, b) => {
  const X = 0.4124 * r + 0.3576 * g + 0.1805 * b, Y = 0.2126 * r + 0.7152 * g + 0.0722 * b, Z = 0.0193 * r + 0.1192 * g + 0.9505 * b, d = X + 15 * Y + 3 * Z;
  return d > 0 ? [4 * X / d, 9 * Y / d] : null;
};
const WHITE = uv(1, 1, 1);
const HUES = [['red', [1, 0, 0]], ['orange', [1, 0.25, 0]], ['yellow', [1, 1, 0]], ['green', [0, 1, 0]], ['cyan', [0, 1, 1]], ['blue', [0, 0, 1]], ['magenta', [1, 0, 1]]]
  .map(([name, c]) => { const p = uv(...c); return [name, Math.atan2(p[1] - WHITE[1], p[0] - WHITE[0])]; });
const hueOf = (du, dv) => {
  const a = Math.atan2(dv, du);
  let best = null, bd = Infinity;
  for (const [name, h] of HUES) { const d = Math.abs(Math.atan2(Math.sin(a - h), Math.cos(a - h))); if (d < bd) { bd = d; best = name; } }
  return best;
};
const r2 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v === null || !Number.isFinite(v) ? null : +v.toFixed(3));
const pct = (n, t) => (t > 0 ? +((100 * n) / t).toFixed(n && (100 * n) / t < 1 ? 3 : 2) : 0);

const HR = 256, HG = 512, HB = 768, NR = 1024, NG = 1280, NB = 1536, REG = 1792, CLIP = REG + 9, CRUSH = CLIP + 1, BLACK = CLIP + 2, NEUT = CLIP + 3, SLOTS = CLIP + 4;

const DISPLAY_WGSL = `
struct U { p: vec4f };
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var<uniform> u: U;
@group(0) @binding(2) var<storage, read_write> outCounts: array<atomic<u32>, ${SLOTS}>;
var<workgroup> local: array<atomic<u32>, ${SLOTS}>;
@compute @workgroup_size(16, 16) fn main(@builtin(global_invocation_id) g: vec3u, @builtin(local_invocation_index) li: u32) {
  for (var i = li; i < ${SLOTS}u; i += 256u) { atomicStore(&local[i], 0u); }
  workgroupBarrier();
  let dim = textureDimensions(src);
  if (g.x < dim.x && g.y < dim.y) {
    let c = vec3u(round(clamp(textureLoad(src, vec2i(g.xy), 0).rgb, vec3f(0.0), vec3f(1.0)) * 255.0));
    let luma = (54u * c.r + 183u * c.g + 19u * c.b) >> 8u;
    atomicAdd(&local[luma], 1u); atomicAdd(&local[${HR}u + c.r], 1u); atomicAdd(&local[${HG}u + c.g], 1u); atomicAdd(&local[${HB}u + c.b], 1u);
    atomicAdd(&local[${REG}u + min(g.x * 3u / dim.x, 2u) + 3u * min(g.y * 3u / dim.y, 2u)], luma);
    let mx = max(c.r, max(c.g, c.b));
    let mn = min(c.r, min(c.g, c.b));
    if (f32(mx) >= u.p.x) { atomicAdd(&local[${CLIP}u], 1u); }
    else if (f32(mx) <= u.p.y) { atomicAdd(&local[${CRUSH}u], 1u); if (mx == 0u) { atomicAdd(&local[${BLACK}u], 1u); } }
    else if (f32(mx - mn) <= u.p.z * f32(mx)) {
      atomicAdd(&local[${NEUT}u], 1u); atomicAdd(&local[${NR}u + c.r], 1u); atomicAdd(&local[${NG}u + c.g], 1u); atomicAdd(&local[${NB}u + c.b], 1u);
    }
  }
  workgroupBarrier();
  for (var i = li; i < ${SLOTS}u; i += 256u) { let v = atomicLoad(&local[i]); if (v > 0u) { atomicAdd(&outCounts[i], v); } }
}
`;

export function readPixels(src, w = src.width, h = src.height) {
  const c = readPixels.canvas || (readPixels.canvas = document.createElement('canvas'));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext('2d', { willReadFrequently: true });
  g.clearRect(0, 0, w, h);
  g.drawImage(src, 0, 0, w, h);
  return g.getImageData(0, 0, w, h);
}

function countPixels(img, o) {
  const { data, width: W, height: H } = img, n = new Uint32Array(SLOTS), rs = new Float64Array(9);
  const colRegion = Uint8Array.from({ length: W }, (_, x) => Math.min(2, ((x * 3) / W) | 0)), clip = o.clip, crush = o.crush, neutral = o.neutral;
  for (let y = 0; y < H; y++) {
    const ry = Math.min(2, ((y * 3) / H) | 0) * 3;
    for (let x = 0, i = y * W * 4; x < W; x++, i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2], luma = (54 * r + 183 * g + 19 * b) >> 8;
      n[luma]++; n[HR + r]++; n[HG + g]++; n[HB + b]++; rs[ry + colRegion[x]] += luma;
      const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
      if (mx >= clip) n[CLIP]++;
      else if (mx <= crush) { n[CRUSH]++; if (mx === 0) n[BLACK]++; }
      else { const mn = r < g ? (r < b ? r : b) : g < b ? g : b; if (mx - mn <= neutral * mx) { n[NEUT]++; n[NR + r]++; n[NG + g]++; n[NB + b]++; } }
    }
  }
  return { counts: n, regionSums: Array.from(rs), width: W, height: H, gpu: false };
}

export function grabDisplay(e, opts = {}) {
  const o = { ...LIGHT_DEFAULTS, ...opts }, d = e.renderer.device, c = e.canvas, w = c.width, h = c.height, U = GPUBufferUsage;
  let G = grabDisplay.state;
  if (!G || G.device !== d) {
    G = grabDisplay.state = { device: d, busy: false, uniform: d.createBuffer({ size: 16, usage: U.UNIFORM | U.COPY_DST }),
      pipe: d.createComputePipeline({ label: 'display light stats', layout: 'auto', compute: { module: d.createShaderModule({ code: DISPLAY_WGSL, label: 'display light stats' }), entryPoint: 'main' } }),
      counts: d.createBuffer({ size: SLOTS * 4, usage: U.STORAGE | U.COPY_SRC | U.COPY_DST }), read: d.createBuffer({ size: SLOTS * 4, usage: U.MAP_READ | U.COPY_DST }) };
  }
  if (G.busy || G.failed) return Promise.resolve(countPixels(readPixels(c), o));
  try {
    if (!G.tex || G.w !== w || G.h !== h) {
      G.tex?.destroy();
      G.tex = d.createTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING, label: 'display light stats' });
      G.w = w; G.h = h;
      G.bg = d.createBindGroup({ layout: G.pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: G.tex.createView() }, { binding: 1, resource: { buffer: G.uniform } }, { binding: 2, resource: { buffer: G.counts } }] });
    }
    d.queue.copyExternalImageToTexture({ source: c }, { texture: G.tex }, [w, h]);
  } catch (err) {
    G.failed = String(err?.message || err);
    return Promise.resolve(countPixels(readPixels(c), o));
  }
  d.queue.writeBuffer(G.uniform, 0, new Float32Array([o.clip, o.crush, o.neutral, 0]));
  const enc = d.createCommandEncoder({ label: 'display light stats' });
  enc.clearBuffer(G.counts);
  const pass = enc.beginComputePass({ label: 'display light stats' });
  pass.setPipeline(G.pipe); pass.setBindGroup(0, G.bg); pass.dispatchWorkgroups(Math.ceil(w / 16), Math.ceil(h / 16)); pass.end();
  enc.copyBufferToBuffer(G.counts, 0, G.read, 0, SLOTS * 4);
  d.queue.submit([enc.finish()]);
  G.busy = true;
  return G.read.mapAsync(GPUMapMode.READ).then(() => {
    const counts = new Uint32Array(G.read.getMappedRange().slice(0));
    G.read.unmap(); G.busy = false;
    return { counts, regionSums: Array.from(counts.subarray(REG, REG + 9)), width: w, height: h, gpu: true };
  }, () => { G.busy = false; return null; });
}

export function displayStats(src, opts = {}) {
  const o = { ...LIGHT_DEFAULTS, ...opts }, m = src?.data ? countPixels(src, o) : src;
  if (!m) return null;
  const { counts: n, width: W, height: H } = m, T = W * H;
  const at = (q) => { let acc = 0; for (let i = 0; i < 256; i++) { acc += n[i]; if (acc >= q * T) return i / 255; } return 1; };
  const bins = Array.from({ length: 32 }, (_, j) => { let s = 0; for (let i = j * 8; i < j * 8 + 8; i++) s += n[i]; return s; });
  const cols = [0, 0, 0], rows = [0, 0, 0];
  for (let x = 0; x < W; x++) cols[Math.min(2, ((x * 3) / W) | 0)]++;
  for (let y = 0; y < H; y++) rows[Math.min(2, ((y * 3) / H) | 0)]++;
  let mean = 0, lin = 0, nr = 0, ng = 0, nb = 0;
  for (let i = 0; i < 256; i++) {
    mean += i * n[i]; lin += LIN[i] * (0.2126 * n[HR + i] + 0.7152 * n[HG + i] + 0.0722 * n[HB + i]);
    nr += LIN[i] * n[NR + i]; ng += LIN[i] * n[NG + i]; nb += LIN[i] * n[NB + i];
  }
  let cast = null;
  const nN = n[NEUT];
  if (nN > 0 && nN >= (o.minNeutral / 100) * T) {
    const p = uv(nr, ng, nb), du = p[0] - WHITE[0], dv = p[1] - WHITE[1], delta = Math.hypot(du, dv);
    cast = { delta: +delta.toFixed(4), hue: delta > 0.002 ? hueOf(du, dv) : 'none', du: +du.toFixed(4), dv: +dv.toFixed(4), neutral: pct(nN, T) };
  }
  return {
    size: [W, H], mean: r3(mean / T / 255), linear: r3(lin / T), p1: r3(at(0.01)), p50: r3(at(0.5)), p99: r3(at(0.99)),
    clipped: pct(n[CLIP], T), crushed: pct(n[CRUSH], T), black: pct(n[BLACK], T),
    regions: m.regionSums.map((s, k) => r3(s / Math.max(1, cols[k % 3] * rows[(k / 3) | 0]) / 255)), histogram: { of: 'luma 0..1', bins }, cast, gpu: m.gpu,
  };
}

export function sceneStats(m) {
  if (!m) return null;
  const glob = new Float64Array(LIGHT_BINS);
  let black = 0, total = 0;
  const regions = m.regions.map((r) => {
    let n = 0, s = 0;
    black += r[0]; total += r[0];
    for (let i = 0; i < LIGHT_BINS; i++) { const c = r[i + 1]; glob[i] += c; total += c; n += c; s += c * (LIGHT_MIN_EV + (i + 0.5) * LIGHT_STEP); }
    return n ? r2(s / n) : null;
  });
  const at = (q) => {
    const want = q * total;
    if (want <= black) return null;
    let acc = black;
    for (let i = 0; i < LIGHT_BINS; i++) { if (acc + glob[i] >= want) return LIGHT_MIN_EV + (i + (glob[i] ? (want - acc) / glob[i] : 0)) * LIGHT_STEP; acc += glob[i]; }
    return LIGHT_MIN_EV + LIGHT_BINS * LIGHT_STEP;
  };
  const ev = { p1: r2(at(0.01)), p5: r2(at(0.05)), p50: r2(at(0.5)), p95: r2(at(0.95)), p99: r2(at(0.99)), max: m.maxExposed > 0 ? r2(Math.log2(m.maxExposed / 0.18)) : null };
  const nits = (e) => (e === null ? null : +((0.18 * 2 ** e) / m.exposure * CANDELA_PER_UNIT).toPrecision(3));
  return {
    ev, range: ev.p1 !== null && ev.p99 !== null ? r2(ev.p99 - ev.p1) : null, nits: { p50: nits(ev.p50), max: m.maxExposed > 0 ? +((m.maxExposed / m.exposure) * CANDELA_PER_UNIT).toPrecision(3) : null },
    exposure: +m.exposure.toPrecision(4), black: pct(black, total), nan: m.nan, inf: m.inf, negative: m.negative, regions, size: [m.width, m.height],
    histogram: { of: 'EV from middle grey after exposure', min: LIGHT_MIN_EV, step: LIGHT_STEP, bins: Array.from(glob) }, debug: m.debug || undefined,
  };
}

const fp = (v) => (v === 0 ? '0' : v < 0.01 ? '<0.01' : v < 1 ? v.toFixed(2) : v.toFixed(1)) + '%';
const sg = (v) => (v === null ? '-inf' : (v > 0 ? '+' : '') + v.toFixed(1));

export function judge(scene, display, opts = {}) {
  const o = { ...LIGHT_DEFAULTS, ...opts }, flags = [];
  if (scene && scene.nan + scene.inf > o.maxNaN) flags.push(`NaN ${scene.nan + scene.inf} px`);
  if (display.black > o.maxBlack) flags.push(`black ${fp(display.black)}`);
  if (display.clipped > o.maxClipped) flags.push(`blown ${fp(display.clipped)}`);
  if (display.crushed > o.maxCrushed) flags.push(`crushed ${fp(display.crushed)}`);
  if (display.cast && display.cast.delta > o.maxCast) flags.push(`cast ${display.cast.hue} ${display.cast.delta.toFixed(3)}`);
  const debug = scene?.debug;
  const flag = debug ? `debug view ${debug}: not judged` : flags.length ? flags.join(', ') : 'ok';
  const reg = display.regions.map((v) => v.toFixed(2).replace(/^0/, '')), regs = `${reg.slice(0, 3).join(' ')}/${reg.slice(3, 6).join(' ')}/${reg.slice(6).join(' ')}`;
  const sc = scene ? `scene median ${sg(scene.ev.p50)} EV, p1..p99 ${sg(scene.ev.p1)}..${sg(scene.ev.p99)}${scene.nits.p50 !== null ? `, ${scene.nits.p50} nits` : ''}, NaN ${scene.nan + scene.inf}` : 'scene n/a';
  const cast = display.cast ? `cast ${display.cast.hue} ${display.cast.delta.toFixed(3)}` : 'cast n/a';
  const line = `${flag} | display mean ${display.mean.toFixed(2)}, clipped ${fp(display.clipped)}, crushed ${fp(display.crushed)}, black ${fp(display.black)} | ${sc} | ${cast} | regions ${regs}`;
  return { flag, flags: debug ? [] : flags, line };
}

export function analyze(sceneRaw, display, opts = {}) {
  const t0 = performance.now(), scene = sceneStats(sceneRaw), disp = displayStats(display, opts), j = disp ? judge(scene, disp, opts) : { flag: 'no picture', flags: [], line: 'no picture' };
  return { flag: j.flag, line: j.line, flags: j.flags, display: disp, scene, thresholds: { ...LIGHT_DEFAULTS, ...opts }, cpuMs: +(performance.now() - t0).toFixed(1) };
}

export async function measure(e, opts = {}) {
  const pending = e.renderer.armLightStats();
  e.render();
  const t0 = performance.now(), display = grabDisplay(e, opts), [raw, disp] = await Promise.all([pending, display]);
  const r = analyze(raw, disp, opts);
  r.ms = +(performance.now() - t0).toFixed(1);
  return r;
}
