import { linearColor } from '../core/math.js';

const BINS = 128, MIN_LOG = -40, MAX_LOG = 16, BIN = (MAX_LOG - MIN_LOG) / BINS, RING = 3, SAMPLE_W = 320;

const HISTOGRAM_WGSL = `
struct M { p: vec4f, m: vec4f, c: vec4f };
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var<uniform> U: M;
@group(0) @binding(2) var<storage, read_write> hist: array<atomic<u32>, ${BINS}>;
var<workgroup> local: array<atomic<u32>, ${BINS}>;
@compute @workgroup_size(16, 16) fn main(@builtin(global_invocation_id) g: vec3u, @builtin(local_invocation_index) li: u32) {
  if (li < ${BINS}u) { atomicStore(&local[li], 0u); }
  workgroupBarrier();
  if (f32(g.x) < U.c.z && f32(g.y) < U.c.w) {
    let uv = (vec2f(g.xy) + 0.5) / U.c.zw;
    let c = textureLoad(src, vec2i(uv * U.c.xy), 0).rgb;
    let L = dot(max(c, vec3f(0.0)), vec3f(0.2126, 0.7152, 0.0722)) * U.p.x;
    let d = (uv - U.m.xy) * vec2f(U.c.x / U.c.y, 1.0) / max(U.m.z, 1e-3);
    let w = mix(1.0, exp(-dot(d, d)), clamp(U.m.w, 0.0, 1.0));
    var bin = 0u;
    if (L > 0.0) { bin = u32(clamp((log2(L) - U.p.y) * U.p.z, 0.0, ${BINS - 1}.0)); }
    atomicAdd(&local[bin], u32(w * 255.0 + 0.5));
  }
  workgroupBarrier();
  if (li < ${BINS}u) { let v = atomicLoad(&local[li]); if (v > 0u) { atomicAdd(&hist[li], v); } }
}
`;

export const CANDELA_PER_UNIT = 15150;
export const NIGHT_VISION = { strength: 1, halfLuminance: 0.45, tint: [0.89, 1.0, 1.31], purkinje: 0.3 };

export const AUTO_EXPOSURE = { min: -30, max: 16, key: 1.3, compensation: [[-6, 0], [-12, -1.5], [-16, -3.5], [-20, -3], [-26, -4.5], [-32, -6]], highlights: 4, highlightPercentile: 0.999, speedUp: 3, speedDown: 1, low: 0.85, high: 0.99, metering: { center: [0.5, 0.5], radius: 0.35, weight: 0 } };

function autoSettings(env) {
  const a = env.autoExposure ?? (env.exposure === undefined ? true : undefined);
  if (!a || a.enabled === false) return null;
  const o = { ...AUTO_EXPOSURE, ...(a === true ? {} : a) };
  o.metering = { ...AUTO_EXPOSURE.metering, ...(a.metering || {}) };
  return o;
}

function curve(c, ev) {
  if (typeof c === 'number') return c;
  if (!Array.isArray(c) || !c.length) return 0;
  const pts = c.slice().sort((a, b) => a[0] - b[0]);
  if (ev <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (ev <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return y0 + ((ev - x0) / Math.max(x1 - x0, 1e-6)) * (y1 - y0); }
  return pts[pts.length - 1][1];
}

export function histogramPercentile(bins, q) {
  const total = bins.reduce((s, v) => s + v, 0);
  if (!total) return null;
  let acc = 0;
  for (let i = 0; i < bins.length; i++) { acc += bins[i]; if (acc >= q * total) return MIN_LOG + (i + 1) * BIN; }
  return MAX_LOG;
}

export function meterHistogram(bins, low, high) {
  const total = bins.reduce((s, v) => s + v, 0);
  if (!total) return null;
  const lo = Math.min(low, high) * total, hi = Math.max(low, high) * total;
  let acc = 0, sum = 0, w = 0;
  for (let i = 0; i < bins.length; i++) {
    const a = acc, b = acc + bins[i]; acc = b;
    const part = Math.max(0, Math.min(b, hi) - Math.max(a, lo));
    if (part > 0) { sum += part * (MIN_LOG + (i + 0.5) * BIN); w += part; }
  }
  return w > 0 ? sum / w : MIN_LOG + (bins.findIndex((v) => v > 0) + 0.5) * BIN;
}

export const exposure = {
  exposureFrame(env, dt) {
    if (this.exposureFixed !== undefined) { this.autoExposure = null; this.autoState = null; this.preExposure = this.displayExposure = this.exposureFixed; return this.exposureFixed; }
    const manual = Math.min(1e12, Math.max(1e-12, env.exposure ?? 1.2));
    const a = autoSettings(env);
    this.autoExposure = a;
    if (!a) { this.autoState = null; this.preExposure = this.displayExposure = manual; return manual; }
    const st = this.autoState || (this.autoState = { log: Math.log2(manual), target: null, ev: null, started: false, fresh: false });
    if (st.fresh) {
      st.fresh = false;
      const h = st.histogram, avg = meterHistogram(h, a.low, a.high);
      if (avg !== null) {
        const ev = typeof a.meter === 'function' ? a.meter({ bins: h, minLog: MIN_LOG, maxLog: MAX_LOG, binSize: BIN, average: avg }) : avg;
        if (Number.isFinite(ev)) {
          const e = Math.min(a.max, Math.max(a.min, ev));
          const before = st.target;
          st.ev = ev; st.target = Math.log2(a.key) - e + curve(a.compensation, e);
          const top = histogramPercentile(h, a.highlightPercentile);
          if (top !== null && Number.isFinite(a.highlights)) st.target = Math.min(st.target, a.highlights - top);
          st.delta = before === null ? Infinity : Math.abs(st.target - before);
        }
      }
    }
    if (st.target !== null) {
      if (!st.started || !(dt > 0) || this.exposureInstant) st.log = st.target;
      else { const k = st.target < st.log ? a.speedUp : a.speedDown; st.log += (st.target - st.log) * (1 - Math.exp(-dt * Math.max(0, k))); }
      st.started = true;
    }
    const P = Math.min(1e12, Math.max(1e-12, 2 ** st.log));
    this.preExposure = this.displayExposure = P;
    return P;
  },

  meterExposure(enc, input) {
    if (!this.autoExposure) return null;
    const d = this.device, M = this.exposureMeter || (this.exposureMeter = this.makeExposureMeter());
    const slot = M.ring.find((r) => !r.busy);
    if (!slot) return null;
    if (M.input !== input) { M.input = input; M.bg = d.createBindGroup({ layout: M.pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: input }, { binding: 1, resource: { buffer: M.uniform } }, { binding: 2, resource: { buffer: M.hist } }] }); }
    const a = this.autoExposure, m = a.metering, sw = Math.min(this.w, SAMPLE_W), sh = Math.max(1, Math.round((sw * this.h) / this.w));
    this.gpu.write(M.uniform, new Float32Array([1 / this.preExposure, MIN_LOG, BINS / (MAX_LOG - MIN_LOG), 0, m.center[0], m.center[1], m.radius, m.weight, this.w, this.h, sw, sh]));
    enc.clearBuffer(M.hist);
    const dispatch = (pass) => { pass.setPipeline(M.pipe); pass.setBindGroup(0, M.bg); pass.dispatchWorkgroups(Math.ceil(sw / 16), Math.ceil(sh / 16)); };
    return { dispatch, finish: () => this.readExposure(enc, M, slot) };
  },

  readExposure(enc, M, slot) {
    enc.copyBufferToBuffer(M.hist, 0, slot.buf, 0, BINS * 4);
    slot.busy = true;
    const gen = this.autoState?.gen || 0;
    (this.afterSubmit || (this.afterSubmit = [])).push(() => {
      M.pending = slot.buf.mapAsync(GPUMapMode.READ).then(() => {
        const bins = Array.from(new Uint32Array(slot.buf.getMappedRange().slice(0)));
        slot.buf.unmap(); slot.busy = false;
        if (this.autoState && (this.autoState.gen || 0) === gen) { this.autoState.histogram = bins; this.autoState.fresh = true; this.autoState.measures = (this.autoState.measures || 0) + 1; }
      }, () => { slot.busy = false; });
    });
  },

  makeExposureMeter() {
    const d = this.device, U = GPUBufferUsage;
    const pipe = d.createComputePipeline({ label: 'exposure histogram', layout: 'auto', compute: { module: d.createShaderModule({ code: HISTOGRAM_WGSL, label: 'exposure histogram' }), entryPoint: 'main' } });
    const ring = Array.from({ length: RING }, (_, i) => ({ buf: d.createBuffer({ size: BINS * 4, usage: U.MAP_READ | U.COPY_DST, label: 'exposure readback ' + i }), busy: false }));
    return { pipe, ring, uniform: this.gpu.uniform(48, 'exposure meter'), hist: d.createBuffer({ size: BINS * 4, usage: U.STORAGE | U.COPY_SRC | U.COPY_DST, label: 'exposure histogram' }), input: null, bg: null, pending: null };
  },

  async settleExposure(render, rounds = 6) {
    if (!this.autoExposure) return;
    let last = null;
    for (let i = 0; i < rounds; i++) {
      render(); await this.exposureMeasured();
      const t = this.autoState?.target ?? null;
      if (t !== null && last !== null && Math.abs(t - last) < 0.05) break;
      last = t;
    }
    render();
  },

  async exposureMeasured() {
    if (this.exposureMeter?.pending) await this.exposureMeter.pending;
  },

  exposureInfo() {
    const st = this.autoState, a = this.autoExposure;
    if (!a) return { auto: false, exposure: this.preExposure };
    return { auto: true, exposure: this.preExposure, ev: st?.ev ?? null, measures: st?.measures || 0, targetExposure: st?.target != null ? 2 ** st.target : null,
      histogram: st?.histogram ? { minLog: MIN_LOG, maxLog: MAX_LOG, bins: st.histogram } : null };
  },

  nightVisionParams(env, raw) {
    const n = env.nightVision, o = { ...NIGHT_VISION, ...(typeof n === 'object' && n ? n : {}) };
    const strength = raw || n === false ? 0 : typeof n === 'number' ? n : o.strength;
    const tint = typeof o.tint === 'string' ? linearColor(o.tint) : o.tint;
    return [strength, CANDELA_PER_UNIT / (this.preExposure || 1), o.halfLuminance, 1 - Math.min(1, Math.max(0, o.purkinje)), ...tint, 0];
  },

  resetExposure() { const st = this.autoState; if (st) { st.started = false; st.fresh = false; st.measures = 0; st.gen = (st.gen || 0) + 1; } },

  lightingSettling() {
    if (this.giActive?.() && !this.giSettled()) { this.resetExposure(); this.litSince = null; return true; }
    const st = this.autoState, a = this.autoExposure, now = performance.now();
    this.litSince ??= now;
    if (!a) return false;
    if (!st || (st.measures || 0) < 3 || !(st.delta < 0.25)) return true;
    return st.ev <= a.min && now - this.litSince < 1500;
  },
};
