import { FRAME, MAX_VOLUMES, MAX_GI_VOLUMES, GI_IRR, GI_DIST } from './shaders/common.js';
import { HDR, DEPTH } from './resources.js';
import { warn } from '../core/validate.js';

export const GI_MAX_PROBES = 32768;
export const GI_FIXED_RAYS = 32;
export const GI_MAX_RAYS = 256;
export const GI_DEFAULTS = { rays: null, probes: null, hysteresis: 0.98, distance: 40, sharpness: 50, lights: 8, bounce: 1, relocate: true, classify: true, change: 0.5, settle: 32, camera: true };
const GI_FORCED_MAX = 4096, GI_BOOST = 4096, GI_CONVERGE = 65536, GI_RAY_BUDGET = 3e6;
export const GI_KEYS = Object.keys(GI_DEFAULTS);
export const GI_UPDATES = ['dynamic', 'once'];
const TILE_I = GI_IRR + 2, TILE_D = GI_DIST + 2;

const PROBES_WGSL = FRAME + /* wgsl */`
struct VO { @builtin(position) pos: vec4f, @location(0) wp: vec3f, @location(1) @interpolate(flat) id: u32, @location(2) @interpolate(flat) c: vec4f };
const CORNERS = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  var o: VO;
  o.id = ii;
  let k = giVolOf(ii);
  if (k == GI_NONE) { o.pos = vec4f(0.0, 0.0, -2.0, 1.0); return o; }
  let v = giVol(k);
  let c = giProbePos(v, ii);
  let rad = min(v.spacing.x, min(v.spacing.y, v.spacing.z)) * 0.11;
  let right = vec3f(frame.view[0][0], frame.view[1][0], frame.view[2][0]);
  let up = vec3f(frame.view[0][1], frame.view[1][1], frame.view[2][1]);
  let q = CORNERS[vi];
  let wp = c + (right * q.x + up * q.y) * rad * 1.5;
  o.pos = frame.viewProj * vec4f(wp, 1.0);
  o.wp = wp; o.c = vec4f(c, rad);
  return o;
}
struct FO { @location(0) col: vec4f, @builtin(frag_depth) depth: f32 };
@fragment fn fs(in: VO) -> FO {
  let ro = frame.camPos.xyz;
  let rd = normalize(in.wp - ro);
  let oc = ro - in.c.xyz;
  let b = dot(oc, rd); let cc = dot(oc, oc) - in.c.w * in.c.w;
  let disc = b * b - cc;
  if (disc < 0.0) { discard; }
  let hp = ro + rd * (-b - sqrt(disc));
  let n = normalize(hp - in.c.xyz);
  let pd = giProbe(in.id);
  var col = giFetch(giIrrUV(in.id, n)).rgb / PI;
  if (pd.w > 0.5) { col = vec3f(0.9, 0.03, 0.03) * frame.exposure.y * (0.4 + 0.6 * max(n.y, 0.0)); }
  var o: FO;
  let cp = frame.viewProj * vec4f(hp, 1.0);
  o.depth = clamp(cp.z / cp.w, 0.0, 1.0);
  o.col = vec4f(exposed(col), 1.0);
  return o;
}
`;

const num = (v, d) => (Number.isFinite(+v) ? +v : d);
const vec3 = (v, d) => (Array.isArray(v) && v.length >= 3 ? v.slice(0, 3).map(Number) : d);

export const irradiance = {
  initIrradiance() {
    this.gi = { volumes: [], version: 0, layout: null, cursor: 0, epoch: 1, debug: 0, headerKey: '', sun: null, light: null, sinceReset: 0, settledOnce: false, last: null };
    this.giSupported = !!this.giBinding;
  },

  addIrradianceVolume(opts = {}) {
    const G = this.gi;
    if (G.volumes.length >= MAX_GI_VOLUMES) { warn(`irradianceVolume: at most ${MAX_GI_VOLUMES} volumes; this one is ignored`); return { set() { return this; }, bake() {}, remove() {}, stats: () => null, enabled: false }; }
    if (!this.giSupported) warn('irradianceVolume: this device has too few sampled textures per shader stage for irradiance volumes; surfaces keep the sky ambient');
    const vol = { id: (G.nextId = (G.nextId || 0) + 1), opts: {}, enabled: true, scheduled: 0, sinceReset: 0, baked: false };
    this.setIrradianceVolume(vol, opts);
    G.volumes.push(vol);
    const r = this;
    const h = {
      get opts() { return { ...vol.opts }; },
      set(o = {}) { r.setIrradianceVolume(vol, { ...vol.opts, ...o }); G.volumes.includes(vol) && r.giInvalidate(); return h; },
      bake() { vol.baked = false; vol.sinceReset = 0; G.epoch++; return h; },
      remove() { const i = G.volumes.indexOf(vol); if (i >= 0) { G.volumes.splice(i, 1); r.giInvalidate(); } },
      get enabled() { return vol.enabled; }, set enabled(x) { vol.enabled = !!x; G.headerKey = ''; },
      stats: () => r.giVolumeStats(vol),
    };
    this.giInvalidate();
    return h;
  },

  setIrradianceVolume(vol, o) {
    const size = vec3(o.size, null), c = vec3(o.center || o.position, null);
    let min = vec3(o.min, null), max = vec3(o.max, null);
    if (!min || !max) {
      if (!c || !size) { warn('irradianceVolume: give center and size, or min and max'); min = [-5, 0, -5]; max = [5, 4, 5]; }
      else { min = c.map((v, i) => v - size[i] / 2); max = c.map((v, i) => v + size[i] / 2); }
    }
    const ext = max.map((v, i) => Math.max(1e-3, v - min[i]));
    let counts;
    if (Array.isArray(o.counts)) counts = o.counts.slice(0, 3).map((n) => Math.max(2, Math.round(n)));
    else { const sp = o.spacing > 0 ? +o.spacing : 1; counts = ext.map((e) => Math.max(2, Math.round(e / sp))); }
    let total = counts[0] * counts[1] * counts[2];
    if (total > GI_MAX_PROBES) {
      const k = Math.cbrt(GI_MAX_PROBES / total);
      counts = counts.map((n) => Math.max(2, Math.floor(n * k)));
      warn(`irradianceVolume: ${total} probes is more than ${GI_MAX_PROBES}; using ${counts.join('x')}`);
      total = counts[0] * counts[1] * counts[2];
    }
    const spacing = ext.map((e, i) => e / counts[i]);
    const update = GI_UPDATES.includes(o.update) ? o.update : 'dynamic';
    if (o.update !== undefined && !GI_UPDATES.includes(o.update)) warn(`irradianceVolume.update: unknown "${o.update}" (use ${GI_UPDATES.join(', ')})`);
    vol.opts = { ...o };
    Object.assign(vol, { min, max, counts, spacing, total, update, name: o.name || 'irradiance volume ' + vol.id,
      blend: Math.max(0, num(o.blend, Math.min(...spacing))), intensity: Math.max(0, num(o.intensity, 1)), bias: Math.max(0, num(o.bias, 0.3)),
      iterations: Math.max(1, Math.round(num(o.iterations, 48))), enabled: o.enabled !== false });
    vol.baked = false; vol.scheduled = 0; vol.sinceReset = 0;
  },

  giInvalidate() { const G = this.gi; G.version++; G.headerKey = ''; G.epoch++; },

  giSettings() {
    const F = this.features.gi, Q = this.q.gi || {};
    if (!F) return null;
    const o = { ...GI_DEFAULTS, ...(typeof F === 'object' ? F : {}) };
    o.rays = Math.max(16, Math.min(GI_MAX_RAYS - GI_FIXED_RAYS, Math.round(o.rays ?? Q.rays ?? 96)));
    o.probes = Math.max(1, Math.round(o.probes ?? Q.probes ?? 128));
    o.hysteresis = Math.min(0.999, Math.max(0, o.hysteresis));
    o.distance = Math.max(0.1, o.distance);
    return o;
  },

  giActive() { return this.giSupported && this.gi.volumes.some((v) => v.enabled) && !!this.features.gi && !this.skip.has('gi'); },

  giCameraSpec(S) {
    const c = S?.camera;
    if (!c) return [];
    const o = typeof c === 'object' && !Array.isArray(c) ? c : {};
    const list = Array.isArray(c) ? c : Array.isArray(o.cascades) ? o.cascades : this.q.gi?.camera || [];
    return list.map((x) => {
      const sp = Math.max(0.05, num(x.spacing, 1)), n = Array.isArray(x.counts) ? x.counts.slice(0, 3).map((v) => Math.max(2, Math.round(v))) : [16, 8, 16];
      return { spacing: sp, counts: n, intensity: Math.max(0, num(x.intensity ?? o.intensity, 1)), bias: Math.max(0, num(x.bias ?? o.bias, 0.3)), blend: Math.max(0, num(x.blend ?? o.blend, sp)) };
    });
  },

  giSyncCamera(f) {
    const G = this.gi, S = this.features.gi && !this.skip.has('gi') ? this.giSettings() : null;
    const spec = this.giCameraSpec(S), key = JSON.stringify(spec);
    if (key !== G.cameraKey) {
      G.cameraKey = key;
      const had = G.volumes.some((v) => v.follow);
      G.volumes = G.volumes.filter((v) => !v.follow);
      spec.forEach((c, k) => {
        const total = c.counts[0] * c.counts[1] * c.counts[2];
        if (G.volumes.length >= MAX_GI_VOLUMES) { warn(`rendering.gi.camera: at most ${MAX_GI_VOLUMES} volumes in all; cascade ${k} is dropped`); return; }
        G.volumes.push({ id: (G.nextId = (G.nextId || 0) + 1), follow: true, cascade: k, name: 'camera cascade ' + k, opts: c, enabled: true, update: 'dynamic', iterations: 1, baked: false,
          counts: c.counts, spacing: [c.spacing, c.spacing, c.spacing], total, intensity: c.intensity, bias: c.bias, blend: c.blend, min: [0, 0, 0], max: [0, 0, 0], cell: null, scroll: 0, pending: null, scheduled: 0, sinceReset: 0 });
      });
      if (had || spec.length) this.giInvalidate();
    }
    if (!f) return;
    const O = this.origin, p = [f.camPos[0] + O[0], f.camPos[1] + O[1], f.camPos[2] + O[2]];
    for (const v of G.volumes) {
      if (!v.follow) continue;
      const s = v.spacing[0], n = v.counts, old = v.cell;
      const cell = n.map((m, k) => {
        const c = p[k] / s, want = Math.floor(c) - Math.floor(m / 2);
        return old && Math.abs(c - (old[k] + m / 2)) <= 0.75 ? old[k] : want;
      });
      if (old && cell.every((c, k) => c === old[k])) continue;
      v.cell = cell;
      v.min = cell.map((c) => c * s); v.max = cell.map((c, k) => (c + n[k]) * s);
      const mod = (a, m) => ((a % m) + m) % m, lin = (x, y, z) => x + n[0] * (y + n[1] * z);
      v.scroll = lin(mod(cell[0], n[0]), mod(cell[1], n[1]), mod(cell[2], n[2]));
      const fresh = [];
      if (!old || cell.some((c, k) => Math.abs(c - old[k]) > 2)) { for (let i = 0; i < v.total; i++) fresh.push(i); G.epoch++; }
      else {
        for (let z = 0; z < n[2]; z++) for (let y = 0; y < n[1]; y++) for (let x = 0; x < n[0]; x++) {
          const w = [cell[0] + x, cell[1] + y, cell[2] + z];
          if (w.some((c, k) => c < old[k] || c >= old[k] + n[k])) fresh.push(lin(mod(w[0], n[0]), mod(w[1], n[1]), mod(w[2], n[2])));
        }
      }
      v.pending = v.pending ? [...new Set([...v.pending, ...fresh])] : fresh;
      G.headerKey = '';
    }
  },

  giLayout() {
    const G = this.gi;
    if (G.layout && G.layout.version === G.version) return G.layout;
    let first = 0;
    for (const v of G.volumes) { v.first = first; first += v.total; }
    const N = Math.max(1, first), maxDim = this.device.limits.maxTextureDimension2D || 8192;
    let W = 256;
    while (W < maxDim && W * W < N * (TILE_I * TILE_I + TILE_D * TILE_D) * 1.15) W *= 2;
    let L;
    for (;;) {
      const icl = Math.floor(Math.log2(W / TILE_I)), dcl = Math.floor(Math.log2(W / TILE_D)), ic = 2 ** icl, dc = 2 ** dcl, ir = Math.ceil(N / ic), dr = Math.ceil(N / dc);
      const distY0 = ir * TILE_I, dataY0 = distY0 + dr * TILE_D, H = dataY0 + Math.ceil(N / W);
      L = { W, H, ic, dc, icl, dcl, distY0, dataY0 };
      if (H <= maxDim || W >= maxDim) break;
      W *= 2;
    }
    if (G.atlas) { const old = G.atlas; (this.afterSubmit || (this.afterSubmit = [])).push(() => old.destroy()); }
    G.atlas = this.device.createTexture({ size: [L.W, L.H], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING, label: 'irradiance volumes' });
    this.giView = G.atlas.createView();
    G.storageView = G.atlas.createView();
    G.layout = { ...L, total: first, version: G.version, id: (G.layoutId = (G.layoutId || 0) + 1) };
    for (const v of G.volumes) { v.scheduled = 0; v.sinceReset = 0; v.baked = false; if (v.follow) v.pending = Array.from({ length: v.total }, (_, i) => i); }
    G.cursor = 0; G.headerKey = '';
    this.frameBindGroups = null;
    return G.layout;
  },

  writeGIHeader() {
    const G = this.gi;
    const on = this.giActive() && !!G.layout && G.layout.version === G.version;
    const list = on ? G.volumes.filter((v) => v.enabled && (!v.follow || v.cell)).sort((a, b) => (a.follow ? 1 + a.cascade : 0) - (b.follow ? 1 + b.cascade : 0)) : [];
    const L = G.layout || { W: 1, H: 1, icl: 0, dcl: 0, distY0: 0, dataY0: 0 };
    const ready = (v) => (v.scheduled >= v.total && !v.pending?.length ? 1 : 0);
    const key = [on, G.debug, this.origin.join(), L.W, L.H, list.map((v) => v.id + ':' + v.first + ':' + ready(v) + ':' + v.intensity + ':' + v.blend + ':' + v.min.join() + ':' + (v.scroll || 0)).join(',')].join('|');
    if (key === G.headerKey) return;
    G.headerKey = key;
    const d = new Float32Array((1 + 2 * MAX_GI_VOLUMES) * 8);
    d.set([list.length, on ? G.debug : 0, L.W, L.H, L.icl, L.dcl, L.distY0, L.dataY0], 0);
    list.forEach((v, k) => {
      const sp = v.spacing, o = this.toRender(v.min.map((x, i) => x + sp[i] / 2)), m = Math.min(...sp) * 0.75 * v.bias;
      d.set([...o, v.first, ...sp, v.intensity], 8 + k * 16);
      d.set([...v.counts, v.blend, m * 0.2, m * 0.8, ready(v), v.follow ? -1 - v.scroll : 0], 16 + k * 16);
    });
    this.gpu.write(this.volumeBuffer, d, MAX_VOLUMES * 32);
  },

  giWatch(f) {
    const G = this.gi, s = f.sunDir, lum = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
    const sun = { dir: s.slice(), e: lum(f.sunCol), sky: (f.env.sky?.ambient ?? 1.5) * (f.env.sky?.intensity ?? 1), lights: this.lightCount || 0, dirs: (f.dirs || []).length };
    const p = G.last;
    G.last = sun;
    if (!p) return;
    const turned = p.dir[0] * s[0] + p.dir[1] * s[1] + p.dir[2] * s[2] < Math.cos(8 * Math.PI / 180);
    const ratio = (a, b) => (a < 1e-6 && b < 1e-6 ? 1 : Math.max(a, b) / Math.max(1e-6, Math.min(a, b)));
    if ((turned && sun.e > 1e-6) || ratio(p.e, sun.e) > 2 || ratio(p.sky, sun.sky) > 1.5 || p.lights !== sun.lights || p.dirs !== sun.dirs) G.epoch++;
  },

  giSchedule(P) {
    const G = this.gi, act = G.volumes.filter((v) => v.enabled && (v.update === 'dynamic' || !v.baked));
    const total = act.reduce((n, v) => n + v.total, 0);
    if (!total) return null;
    const forced = [];
    for (const v of act) {
      if (!v.pending?.length) continue;
      const take = v.pending.splice(0, Math.max(0, GI_FORCED_MAX - forced.length));
      for (const i of take) forced.push(v.first + i);
      v.scheduled += take.length;
    }
    const seen = new Set(forced);
    if (this.giBoost) P = Math.max(P, Math.min(total, GI_BOOST));
    const n = Math.min(P, total), out = [];
    for (const i of forced) out.push((i | 0x80000000) >>> 0);
    let c = G.cursor % total;
    for (let k = 0; k < n; k++) {
      let at = c, vi = 0;
      while (at >= act[vi].total) { at -= act[vi].total; vi++; }
      const v = act[vi], i = v.first + at;
      c = (c + 1) % total;
      if (seen.has(i)) continue;
      out.push(i); v.scheduled++; v.sinceReset++;
    }
    G.cursor = c;
    for (const v of act) if (v.update === 'once' && v.sinceReset >= v.total * v.iterations) v.baked = true;
    return out.length ? Uint32Array.from(out) : null;
  },

  giPass(enc, f) {
    const G = this.gi;
    if (this.inView) return;
    this.giSyncCamera(f);
    if (!this.giActive()) { G.running = false; this.writeGIHeader(); return; }
    this.giLayout();
    this.rayTracer();
    const S = this.giSettings();
    if (!this.rt || !S) { this.writeGIHeader(); return; }
    this.rt.allMaterials = true;
    this.giWatch(f);
    if (G.epoch !== G.seenEpoch) { G.seenEpoch = G.epoch; for (const v of G.volumes) { v.sinceReset = 0; if (v.update === 'dynamic') v.baked = false; } G.settledOnce = false; G.converge = true; }
    const ready = this.rt.update(enc, f) && this.rt.warm();
    if (!ready) { G.running = false; this.writeGIHeader(); return; }
    const scheds = G.converge ? this.giConvergeSweeps(S) : null;
    const sched = scheds ? null : this.giSchedule(S.probes);
    this.writeGIHeader();
    G.running = !!(sched || scheds);
    if (!G.running) return;
    this.rt.giUpdate(enc, f, { layout: G.layout, atlas: G.storageView, sched, scheds, settings: S, epoch: G.epoch, frame: this.frameNo || 0 });
    if (!G.settledOnce && this.giSettled()) { G.settledOnce = true; if (this.probes?.length) this.bakeProbes(); }
  },

  giConvergeSweeps(S) {
    const G = this.gi, act = G.volumes.filter((v) => v.enabled && (v.update === 'dynamic' || !v.baked)), total = act.reduce((n, v) => n + v.total, 0);
    if (!total || total > 2 * GI_FORCED_MAX) { G.converge = false; return null; }
    const left = Math.max(...act.map((v) => Math.ceil(Math.max(0, v.total * (v.update === 'once' ? v.iterations : S.settle) - v.sinceReset) / v.total)));
    const work = total * (S.rays || 96) * (1 + Math.min(this.lightCount || 0, S.lights ?? 8)), budget = this.features.rayTracing ? GI_RAY_BUDGET / 2 : GI_RAY_BUDGET;
    const k = Math.max(1, Math.min(left, Math.floor(GI_CONVERGE / total), Math.floor(budget / work)));
    if (k >= left) G.converge = false;
    const out = [];
    for (let i = 0; i < k; i++) { const s = this.giSchedule(total); if (s) out.push(s); }
    return out.length ? out : null;
  },

  giSettled() {
    if (!this.giActive()) return true;
    const S = this.giSettings(), G = this.gi;
    if (!G.layout || G.layout.version !== G.version || G.epoch !== G.seenEpoch) return false;
    return G.volumes.every((v) => !v.enabled || (v.scheduled >= v.total && (v.update === 'once' ? v.baked : v.sinceReset >= v.total * S.settle)));
  },

  giSettleFrames() {
    if (this.giSettled()) return 0;
    const S = this.giSettings(), G = this.gi;
    let need = 0;
    for (const v of G.volumes) if (v.enabled) need += Math.max(0, v.total * (v.update === 'once' ? v.iterations : S.settle) - v.sinceReset);
    return Math.min(240, Math.ceil(need / Math.max(1, S.probes)) + 2);
  },

  giVolumeStats(vol) {
    const S = this.giSettings();
    return { name: vol.name, enabled: vol.enabled, update: vol.update, counts: vol.counts.slice(), probes: vol.total, spacing: vol.spacing.map((x) => +x.toFixed(3)), min: vol.min.slice(), max: vol.max.slice(),
      first: vol.first ?? null, updates: S ? +(vol.sinceReset / vol.total).toFixed(2) : 0, ready: vol.scheduled >= vol.total, baked: vol.update === 'once' ? vol.baked : null, ...(this.rt?.giProbeStates?.(vol) || {}) };
  },

  giStats() {
    const G = this.gi;
    if (!G.volumes.length) return null;
    const S = this.giSettings(), L = G.layout, total = G.volumes.reduce((n, v) => n + v.total, 0);
    return { supported: this.giSupported, active: this.giActive(), running: !!G.running, settled: this.giSettled(), volumes: G.volumes.map((v) => this.giVolumeStats(v)), probes: total,
      settings: S, raysPerFrame: S && G.running ? Math.min(S.probes, total) * (S.rays + GI_FIXED_RAYS) : 0,
      atlas: L ? [L.W, L.H] : null, memoryMB: L ? +((L.W * L.H * 8 + total * (32 + 64 * 16 + GI_DIST * GI_DIST * 8) + (S ? S.probes : 0) * GI_MAX_RAYS * 16) / 1048576).toFixed(2) : 0, epoch: G.epoch };
  },

  giDebugView(name) { this.gi.debug = name === 'gi' ? 1 : name === 'giprobes' ? 2 : 0; this.gi.headerKey = ''; return this.gi.debug; },

  drawGIProbes(pass, samples) {
    const G = this.gi;
    if (G.debug !== 2 || !G.layout || !this.giActive()) return;
    const key = 'giprobes|' + samples;
    const pipe = this.pipe(key, () => {
      const mod = this.modules.giProbes || (this.modules.giProbes = this.compile(PROBES_WGSL, 'irradiance probes'));
      return { label: key, layout: this.giProbesPL || (this.giProbesPL = this.device.createPipelineLayout({ bindGroupLayouts: [this.frameLayout] })),
        vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format: HDR }] },
        depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'greater' }, multisample: { count: samples } };
    }, true);
    if (!pipe) return;
    pass.setPipeline(pipe); pass.setBindGroup(0, this.frameBindGroups.main);
    pass.draw(6, G.layout.total);
  },
};
