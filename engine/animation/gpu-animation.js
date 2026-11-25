import { PS, modelSpace, skinRows } from './skeleton.js';
import { JOINT_FLOATS } from '../render/skinning.js';

const MEMBER_FLOATS = 12;

const WGSL = `
struct U { time: f32, prevTime: f32, count: u32, joints: u32, previous: u32, p0: u32, p1: u32, p2: u32 };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> frames: array<vec4f>;
@group(0) @binding(2) var<storage, read> clips: array<vec4f>;
@group(0) @binding(3) var<storage, read> members: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> palette: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> previous: array<vec4f>;
fn frameOf(c: u32, t: f32) -> vec3f {
  let k = clips[c];
  let last = max(k.y - 1.0, 0.0);
  var f = t * k.z;
  if (k.w > 0.5 && last > 0.0) { f = f - floor(f / last) * last; } else { f = clamp(f, 0.0, last); }
  let i0 = min(floor(f), last);
  return vec3f(k.x + i0, k.x + min(i0 + 1.0, last), f - i0);
}
fn row(fr: vec3f, j: u32, r: u32) -> vec4f {
  return mix(frames[(u32(fr.x) * u.joints + j) * 3u + r], frames[(u32(fr.y) * u.joints + j) * 3u + r], fr.z);
}
fn pose(A: vec4f, B: vec4f, C: vec4f, t: f32, j: u32, r: u32) -> vec4f {
  var v = row(frameOf(u32(A.y), (t - A.z) * A.w), j, r);
  if (B.x >= 0.0) {
    let w = clamp((t - B.w) / max(C.x, 1e-4), 0.0, 1.0);
    v = mix(v, row(frameOf(u32(B.x), (t - B.y) * B.z), j, r), w * C.y);
  }
  return v;
}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  if (i >= u.count * u.joints) { return; }
  let m = i / u.joints; let j = i % u.joints;
  let A = members[m * 3u]; let B = members[m * 3u + 1u]; let C = members[m * 3u + 2u];
  let o = (u32(A.x) + j) * 3u;
  for (var r = 0u; r < 3u; r++) {
    palette[o + r] = pose(A, B, C, u.time, j, r);
    if (u.previous == 1u) { previous[o + r] = pose(A, B, C, u.prevTime, j, r); }
  }
}`;

export class GpuAnimation {
  constructor(engine, asset, { clips, fps = 30, name, inPlace = true, rootJoint } = {}) {
    if (!asset?.skeleton) throw new Error('gpuAnimation needs a skinned asset (a skinned glTF, or a builder returning skeleton)');
    this.engine = engine; this.asset = asset; this.skeleton = asset.skeleton; this.fps = fps; this.name = name || asset.name;
    const all = asset.clips || new Map(), wanted = clips ? clips.map((c) => (typeof c === 'string' ? all.get(c) : c)) : [...all.values()];
    if (clips) clips.forEach((c, i) => { if (!wanted[i]) throw new Error(`gpuAnimation: no clip "${c}" on ${asset.name} (clips: ${[...all.keys()].join(', ') || 'none'})`); });
    if (!wanted.length) throw new Error(`gpuAnimation: ${asset.name} has no clips`);
    this.clips = wanted; this.clipIndex = new Map(wanted.map((c, i) => [c.name, i]));
    this.inPlace = inPlace; this.rootJoint = rootJoint;
    this.time = 0; this.prevTime = 0; this.members = []; this.byEntity = new Map();
    this.data = new Float32Array(16 * MEMBER_FLOATS); this.dirty = true;
    this.bake();
    this.offSystem = engine.world.addSystem((w, dt) => this.advance(dt), 50, 'animation');
    engine.world.onDestroy((id) => this.forget(id));
    const r = engine.renderer;
    (r.paletteWriters || (r.paletteWriters = [])).push(this.writer = () => this.dispatch());
  }

  bake() {
    const s = this.skeleton, P = s.paletteCount, pose = new Float32Array(s.count * PS), model = new Float32Array(s.count * PS);
    const table = [], rows = [];
    let frame = 0;
    const rj = this.inPlace ? this.rootIndex() : -1, ro = rj * PS;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], R = s.root;
    for (const clip of this.clips) {
      const d = clip.duration || 0, n = Math.max(1, Math.round(d * this.fps)), count = d > 0 ? n + 1 : 1;
      const out = new Float32Array(count * P * JOINT_FLOATS);
      for (let f = 0; f < count; f++) {
        pose.set(s.rest);
        clip.sample(s, d > 0 ? (f === n && clip.loop ? 0 : (f / n) * d) : 0, pose);
        if (rj >= 0) { pose[ro] = s.rest[ro]; pose[ro + 2] = s.rest[ro + 2]; }
        modelSpace(s, pose, model);
        skinRows(s, model, out, f * P);
        for (let k = 0; k < P; k++) {
          const o = s.paletteJoints[k] * PS;
          let x = model[o], y = model[o + 1], z = model[o + 2];
          if (R) { const px = R[0] * x + R[4] * y + R[8] * z + R[12], py = R[1] * x + R[5] * y + R[9] * z + R[13], pz = R[2] * x + R[6] * y + R[10] * z + R[14]; x = px; y = py; z = pz; }
          lo[0] = Math.min(lo[0], x); lo[1] = Math.min(lo[1], y); lo[2] = Math.min(lo[2], z); hi[0] = Math.max(hi[0], x); hi[1] = Math.max(hi[1], y); hi[2] = Math.max(hi[2], z);
        }
      }
      table.push(frame, count, d > 0 ? n / d : 0, clip.loop ? 1 : 0);
      rows.push(out); frame += count;
    }
    const frames = new Float32Array(frame * P * JOINT_FLOATS);
    let at = 0; for (const r of rows) { frames.set(r, at); at += r.length; }
    const rs = R ? Math.hypot(R[0], R[1], R[2]) : 1;
    this.bounds = { center: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], radius: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 + s.pad * rs };
    this.frameCount = frame; this.bytes = frames.byteLength;
    const g = this.engine.renderer.gpu, S = GPUBufferUsage.STORAGE;
    this.framesBuffer = g.buffer(frames, S, 'gpu animation frames ' + this.name);
    this.clipBuffer = g.buffer(new Float32Array(table), S, 'gpu animation clips ' + this.name);
  }

  rootIndex() {
    const s = this.skeleton;
    if (this.rootJoint != null) return s.joint(this.rootJoint);
    let best = -1;
    for (const c of this.clips) for (let i = 0; i < c.tracks.length; i++) { const j = c.bind(s)[i]; if (j >= 0 && c.tracks[i].p === 0 && (best < 0 || j < best)) best = j; }
    return best;
  }
  add(opts = {}) {
    const { clip = this.clips[0].name, time = 0, speed = 1, ...place } = opts;
    const e = this.engine, id = e.scene.add(this.asset, place);
    e.skeletal.remove(id); e.world.remove(id, 'skeleton');
    const r = e.renderer, base = r.allocPalette(this.skeleton.paletteCount);
    const m = { entity: id, base, index: this.members.length, crowd: this, bounds: this.bounds, clip: this.clipOf(clip), start: this.time - (speed ? time / speed : 0), speed, next: null };
    this.members.push(m); this.byEntity.set(id, m);
    e.world.add(id, 'skeleton', m);
    this.write(m);
    return id;
  }
  clipOf(c) {
    const i = typeof c === 'number' ? c : this.clipIndex.get(c);
    if (i === undefined || !this.clips[i]) throw new Error(`gpuAnimation ${this.name}: clip "${c}" was not baked (baked: ${this.clips.map((k) => k.name).join(', ')})`);
    return i;
  }
  member(id) { const m = this.byEntity.get(id); if (!m) throw new Error(`entity ${id} is not in gpuAnimation ${this.name}`); return m; }
  play(id, clip, { fade = 0.25, speed, time, sync = false } = {}) {
    const m = this.member(id), c = this.clipOf(clip), cur = m.next || m;
    if (cur.clip === c && time === undefined && !sync) { if (speed !== undefined) this.speed(id, speed); return this; }
    const sp = speed ?? cur.speed, from = this.clips[cur.clip].duration || 1, to = this.clips[c].duration || 1;
    let t = time ?? 0;
    if (sync && time === undefined) { const ph = ((this.time - cur.start) * cur.speed) / from; t = (ph - Math.floor(ph)) * to; }
    this.settle(m);
    const start = this.time - (sp ? t / sp : 0);
    if (fade <= 0) { m.clip = c; m.start = start; m.speed = sp; m.next = null; }
    else m.next = { clip: c, start, speed: sp, fadeStart: this.time, fade };
    this.write(m);
    return this;
  }
  speed(id, s) {
    const m = this.member(id), k = m.next || m, t = (this.time - k.start) * k.speed;
    k.speed = s; k.start = s ? this.time - t / s : this.time;
    this.write(m);
    return this;
  }
  state(id) {
    const m = this.member(id), k = m.next && this.time - m.next.fadeStart >= m.next.fade ? m.next : m, c = this.clips[k.clip], d = c.duration || 1;
    let t = (this.time - k.start) * k.speed; if (c.loop) t = ((t % d) + d) % d; else t = Math.max(0, Math.min(d, t));
    return { clip: c.name, time: +t.toFixed(3), speed: k.speed, fading: !!(m.next && this.time - m.next.fadeStart < m.next.fade) };
  }
  settle(m) {
    const n = m.next;
    if (!n) return;
    if (this.time - n.fadeStart >= n.fade) { m.clip = n.clip; m.start = n.start; m.speed = n.speed; m.next = null; return; }
    const w = (this.time - n.fadeStart) / n.fade;
    if (w >= 0.5) { m.clip = n.clip; m.start = n.start; m.speed = n.speed; }
    m.next = null;
  }
  remove(id) { this.engine.world.destroy(id); }
  forget(id) {
    const m = this.byEntity.get(id);
    if (!m) return;
    this.engine.renderer.freePalette(m.base, this.skeleton.paletteCount);
    const last = this.members.pop();
    if (last !== m) { this.members[m.index] = last; last.index = m.index; this.write(last); }
    this.byEntity.delete(id);
    this.dirty = true;
  }
  write(m) {
    const need = (m.index + 1) * MEMBER_FLOATS;
    if (this.data.length < need) { const d = new Float32Array(Math.max(need, this.data.length * 2)); d.set(this.data); this.data = d; }
    const o = m.index * MEMBER_FLOATS, n = m.next, D = this.data;
    D[o] = m.base; D[o + 1] = m.clip; D[o + 2] = m.start; D[o + 3] = m.speed;
    D[o + 4] = n ? n.clip : -1; D[o + 5] = n ? n.start : 0; D[o + 6] = n ? n.speed : 0; D[o + 7] = n ? n.fadeStart : 0;
    D[o + 8] = n ? n.fade : 1; D[o + 9] = 1; D[o + 10] = 0; D[o + 11] = 0;
    this.dirty = true;
  }
  advance(dt) {
    this.time += dt;
    for (const m of this.members) if (m.next && this.time - m.next.fadeStart >= m.next.fade) { this.settle(m); this.write(m); }
    if (this.time > 3600) {
      const T = this.time - 60;
      this.time -= T; this.prevTime -= T;
      for (const m of this.members) { m.start -= T; if (m.next) { m.next.start -= T; m.next.fadeStart -= T; } this.write(m); }
    }
  }
  dispatch() {
    const r = this.engine.renderer, d = r.device, n = this.members.length;
    if (!n || !r.paletteBuffer) { this.prevTime = this.time; return; }
    const bytes = n * MEMBER_FLOATS * 4;
    if (!this.memberBuffer || this.memberBuffer.size < bytes) {
      this.memberBuffer?.destroy();
      this.memberBuffer = d.createBuffer({ size: Math.max(256, Math.ceil(bytes * 1.5 / 16) * 16), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'gpu animation members ' + this.name });
      this.bindGroup = null; this.dirty = true;
    }
    if (this.dirty) { r.gpu.write(this.memberBuffer, this.data.subarray(0, n * MEMBER_FLOATS)); this.dirty = false; }
    const vel = !!(r.screen?.velocity && r.prevPaletteBuffer);
    if (!this.pipeline) {
      this.pipeline = d.createComputePipeline({ label: 'gpu animation', layout: 'auto', compute: { module: d.createShaderModule({ code: WGSL, label: 'gpu animation' }), entryPoint: 'main' } });
      this.uniform = r.gpu.uniform(32, 'gpu animation');
    }
    const prev = vel ? r.prevPaletteBuffer : this.dummy || (this.dummy = d.createBuffer({ size: 256, usage: GPUBufferUsage.STORAGE, label: 'gpu animation no previous' }));
    if (!this.bindGroup || this.bindGroup.palette !== r.paletteBuffer || this.bindGroup.prev !== prev) {
      this.bindGroup = d.createBindGroup({ layout: this.pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: this.uniform } }, { binding: 1, resource: { buffer: this.framesBuffer } }, { binding: 2, resource: { buffer: this.clipBuffer } },
        { binding: 3, resource: { buffer: this.memberBuffer } }, { binding: 4, resource: { buffer: r.paletteBuffer } }, { binding: 5, resource: { buffer: prev } }] });
      this.bindGroup.palette = r.paletteBuffer; this.bindGroup.prev = prev;
    }
    const u = new ArrayBuffer(32), f = new Float32Array(u), i = new Uint32Array(u);
    f[0] = this.time; f[1] = this.prevTime; i[2] = n; i[3] = this.skeleton.paletteCount; i[4] = vel ? 1 : 0;
    d.queue.writeBuffer(this.uniform, 0, u);
    const enc = d.createCommandEncoder({ label: 'gpu animation' }), pass = enc.beginComputePass({ label: 'gpu animation ' + this.name });
    pass.setPipeline(this.pipeline); pass.setBindGroup(0, this.bindGroup); pass.dispatchWorkgroups(Math.ceil(n * this.skeleton.paletteCount / 64)); pass.end();
    d.queue.submit([enc.finish()]);
    this.prevTime = this.time;
  }
  info() { return { name: this.name, members: this.members.length, clips: this.clips.map((c) => c.name), fps: this.fps, frames: this.frameCount, joints: this.skeleton.paletteCount, bakedKB: Math.round(this.bytes / 1024), time: +this.time.toFixed(3) }; }
  dispose() {
    for (const m of [...this.members]) this.engine.world.destroy(m.entity);
    this.offSystem();
    const r = this.engine.renderer, w = r.paletteWriters || [], k = w.indexOf(this.writer); if (k >= 0) w.splice(k, 1);
    const list = this.engine.gpuAnimations || [], j = list.indexOf(this); if (j >= 0) list.splice(j, 1);
    for (const b of [this.framesBuffer, this.clipBuffer, this.memberBuffer, this.dummy]) b?.destroy();
  }
}
