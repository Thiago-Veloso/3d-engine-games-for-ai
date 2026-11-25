export const LIGHT_BINS = 96, LIGHT_MIN_EV = -32, LIGHT_STEP = 0.5, LIGHT_SLOTS = LIGHT_BINS + 1;
const REGION_SLOTS = 9 * LIGHT_SLOTS, NAN = REGION_SLOTS, INF = NAN + 1, NEG = NAN + 2, MAXL = NAN + 3, COUNT = NAN + 4;

const LIGHT_WGSL = `
struct U { k: vec4f };
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var<uniform> u: U;
@group(0) @binding(2) var<storage, read_write> outCounts: array<atomic<u32>, ${COUNT}>;
var<workgroup> local: array<atomic<u32>, ${COUNT}>;
fn special(v: f32) -> u32 {
  let b = bitcast<u32>(v);
  if ((b & 0x7f800000u) != 0x7f800000u) { return 0u; }
  return select(2u, 1u, (b & 0x007fffffu) != 0u);
}
@compute @workgroup_size(16, 16) fn main(@builtin(global_invocation_id) g: vec3u, @builtin(local_invocation_index) li: u32) {
  for (var i = li; i < ${COUNT}u; i += 256u) { atomicStore(&local[i], 0u); }
  workgroupBarrier();
  let dim = textureDimensions(src);
  if (g.x < dim.x && g.y < dim.y) {
    let c = textureLoad(src, vec2i(g.xy), 0).rgb;
    let s = max(max(special(c.r), special(c.g)), special(c.b));
    if (s == 1u) { atomicAdd(&local[${NAN}u], 1u); }
    else if (s == 2u) { atomicAdd(&local[${INF}u], 1u); }
    else {
      if (min(c.r, min(c.g, c.b)) < 0.0) { atomicAdd(&local[${NEG}u], 1u); }
      let L = dot(max(c, vec3f(0.0)), vec3f(0.2126, 0.7152, 0.0722)) * u.k.x;
      let r = min(g.x * 3u / dim.x, 2u) + 3u * min(g.y * 3u / dim.y, 2u);
      var slot = r * ${LIGHT_SLOTS}u;
      if (L > 0.0) {
        slot += 1u + u32(clamp((log2(L) - u.k.y) * u.k.z, 0.0, ${LIGHT_BINS - 1}.0));
        atomicMax(&local[${MAXL}u], bitcast<u32>(L));
      }
      atomicAdd(&local[slot], 1u);
    }
  }
  workgroupBarrier();
  for (var i = li; i < ${COUNT}u; i += 256u) {
    let v = atomicLoad(&local[i]);
    if (v > 0u) { if (i == ${MAXL}u) { atomicMax(&outCounts[i], v); } else { atomicAdd(&outCounts[i], v); } }
  }
}
`;

export const lightStats = {
  armLightStats(timeoutMs = 3000) {
    if (this.lightArm) return this.lightArm.promise;
    const arm = {};
    arm.promise = new Promise((res) => { arm.resolve = res; arm.timer = setTimeout(() => { if (this.lightArm === arm) this.lightArm = null; res(null); }, timeoutMs); });
    this.lightArm = arm;
    return arm.promise;
  },

  measureLight(enc, input) {
    const arm = this.lightArm;
    if (!arm || this.inView || this.lightMeter?.busy) return;
    this.lightArm = null;
    const d = this.device, U = GPUBufferUsage;
    const L = this.lightMeter || (this.lightMeter = {
      pipe: d.createComputePipeline({ label: 'light stats', layout: 'auto', compute: { module: d.createShaderModule({ code: LIGHT_WGSL, label: 'light stats' }), entryPoint: 'main' } }),
      uniform: this.gpu.uniform(16, 'light stats'),
      counts: d.createBuffer({ size: COUNT * 4, usage: U.STORAGE | U.COPY_SRC | U.COPY_DST, label: 'light stats' }),
      read: d.createBuffer({ size: COUNT * 4, usage: U.MAP_READ | U.COPY_DST, label: 'light stats readback' }),
    });
    const pre = this.preExposure ?? 1, disp = this.displayExposure ?? pre, k = disp / pre / 0.18;
    this.gpu.write(L.uniform, new Float32Array([k, LIGHT_MIN_EV, 1 / LIGHT_STEP, 0]));
    const bg = d.createBindGroup({ layout: L.pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: input }, { binding: 1, resource: { buffer: L.uniform } }, { binding: 2, resource: { buffer: L.counts } }] });
    enc.clearBuffer(L.counts);
    const pass = enc.beginComputePass({ label: 'light stats', timestampWrites: this.tsw('lightStats') });
    pass.setPipeline(L.pipe); pass.setBindGroup(0, bg); pass.dispatchWorkgroups(Math.ceil(this.w / 16), Math.ceil(this.h / 16)); pass.end();
    enc.copyBufferToBuffer(L.counts, 0, L.read, 0, COUNT * 4);
    L.busy = true;
    const meta = { preExposure: pre, exposure: disp, width: this.w, height: this.h, debug: this.debug || this.rtView || (this.ptView ? 'pathtrace' : '') };
    (this.afterSubmit || (this.afterSubmit = [])).push(() => {
      L.read.mapAsync(GPUMapMode.READ).then(() => {
        const raw = new Uint32Array(L.read.getMappedRange().slice(0));
        L.read.unmap(); L.busy = false;
        clearTimeout(arm.timer);
        const regions = Array.from({ length: 9 }, (_, r) => Array.from(raw.subarray(r * LIGHT_SLOTS, (r + 1) * LIGHT_SLOTS)));
        const maxBits = new Float32Array(new Uint32Array([raw[MAXL]]).buffer)[0];
        arm.resolve({ ...meta, regions, nan: raw[NAN], inf: raw[INF], negative: raw[NEG], maxExposed: maxBits * 0.18 });
      }, () => { L.busy = false; clearTimeout(arm.timer); arm.resolve(null); });
    });
  },
};
