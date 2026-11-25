const FILL_WGSL = `
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return vec4f(p * 2.0 - 1.0, 0.0, 1.0); }
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f { return vec4f(fract(p.xy * 0.001), 0.01, 0.01); }`;

const COMPUTE_WGSL = `
@group(0) @binding(0) var<storage, read_write> o: array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  var v = vec4f(f32(id.x) * 1e-6, 0.5, 0.25, 0.125);
  for (var i = 0u; i < 256u; i++) { v = fract(v * 1.0001 + v.yzwx * 0.37 + vec4f(0.1)); }
  o[id.x] = v;
}`;

const COPY_WGSL = `
@group(0) @binding(0) var<storage, read> a: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> b: array<vec4f>;
@compute @workgroup_size(256) fn main(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) n: vec3u) {
  let i = id.x + id.y * n.x * 256u;
  if (i < arrayLength(&a)) { b[i] = a[i] * 1.0001; }
}`;

const RAYS_WGSL = `
struct Node { lo: vec4f, hi: vec4f };
@group(0) @binding(0) var<storage, read> nodes: array<Node>;
@group(0) @binding(1) var<storage, read_write> hits: array<f32>;
@group(0) @binding(2) var<uniform> P: vec4u;
fn hash(x: u32) -> u32 { var v = x * 747796405u + 2891336453u; v = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u; return (v >> 22u) ^ v; }
fn rnd(s: ptr<function, u32>) -> f32 { *s = hash(*s); return f32(*s) / 4294967295.0; }
fn slab(o: vec3f, inv: vec3f, n: Node, tmax: f32) -> f32 {
  let a = (n.lo.xyz - o) * inv; let b = (n.hi.xyz - o) * inv;
  let t0 = max(max(min(a.x, b.x), min(a.y, b.y)), max(min(a.z, b.z), 0.0));
  let t1 = min(min(max(a.x, b.x), max(a.y, b.y)), min(max(a.z, b.z), tmax));
  return select(-1.0, t0, t0 <= t1);
}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  var s = id.x * 9781u + 1u;
  let o = vec3f(rnd(&s), rnd(&s), rnd(&s)) * 64.0;
  let d = normalize(vec3f(rnd(&s), rnd(&s), rnd(&s)) * 2.0 - 1.0);
  let inv = 1.0 / select(d, vec3f(1e-6), abs(d) < vec3f(1e-6));
  var stack: array<u32, 32>; var sp = 1u; stack[0] = 0u;
  var best = 1e9; let leaves = P.x; let total = 2u * leaves - 1u;
  while (sp > 0u) {
    sp -= 1u; let i = stack[sp];
    let t = slab(o, inv, nodes[i], best);
    if (t < 0.0) { continue; }
    if (i >= leaves - 1u) { best = min(best, t + 0.001); continue; }
    let l = 2u * i + 1u;
    if (l < total && sp < 30u) { stack[sp] = l; stack[sp + 1u] = l + 1u; sp += 2u; }
  }
  hits[id.x] = best;
}`;

function morton(x, y, z) {
  const s = (v) => { v = Math.min(1023, Math.max(0, v | 0)); v = (v | (v << 16)) & 0x030000ff; v = (v | (v << 8)) & 0x0300f00f; v = (v | (v << 4)) & 0x030c30c3; return (v | (v << 2)) & 0x09249249; };
  return (s(x) << 2) | (s(y) << 1) | s(z);
}

function boxTree(leaves) {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const boxes = [];
  for (let i = 0; i < leaves; i++) { const c = [rnd() * 64, rnd() * 64, rnd() * 64], h = 0.15 + rnd() * 0.5; boxes.push({ c, h, m: morton(c[0] * 16, c[1] * 16, c[2] * 16) }); }
  boxes.sort((a, b) => a.m - b.m);
  const total = 2 * leaves - 1, data = new Float32Array(total * 8);
  for (let i = 0; i < leaves; i++) { const b = boxes[i], k = (leaves - 1 + i) * 8; data.set([b.c[0] - b.h, b.c[1] - b.h, b.c[2] - b.h, 0, b.c[0] + b.h, b.c[1] + b.h, b.c[2] + b.h, 0], k); }
  for (let i = leaves - 2; i >= 0; i--) {
    const a = (2 * i + 1) * 8, b = (2 * i + 2) * 8, k = i * 8;
    for (let j = 0; j < 3; j++) { data[k + j] = Math.min(data[a + j], data[b + j]); data[k + 4 + j] = Math.max(data[a + 4 + j], data[b + 4 + j]); }
  }
  return data;
}

export const BENCH_WORK = { fillMpx: 2048 * 2048 * 12 / 1e6, computeGop: (1 << 18) * 256 * 12 / 1e9, copyGB: 64 * 1048576 * 2 / 1e9, rays: 1 << 14 };

export async function prepareBench(device) {
  const U = GPUBufferUsage;
  const mod = (code) => device.createShaderModule({ code });
  const fillTex = device.createTexture({ size: [2048, 2048], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT });
  const fillMod = mod(FILL_WGSL);
  const [fillPipe, computePipe, copyPipe, raysPipe] = await Promise.all([
    device.createRenderPipelineAsync({ layout: 'auto', vertex: { module: fillMod, entryPoint: 'vs' }, fragment: { module: fillMod, entryPoint: 'fs', targets: [{ format: 'rgba16float', blend: { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } } }] }, primitive: { topology: 'triangle-list' } }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: mod(COMPUTE_WGSL), entryPoint: 'main' } }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: mod(COPY_WGSL), entryPoint: 'main' } }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: mod(RAYS_WGSL), entryPoint: 'main' } }),
  ]);
  const computeBuf = device.createBuffer({ size: (1 << 18) * 16, usage: U.STORAGE });
  const copyA = device.createBuffer({ size: 64 * 1048576, usage: U.STORAGE }), copyB = device.createBuffer({ size: 64 * 1048576, usage: U.STORAGE });
  const leaves = 1 << 14, tree = boxTree(leaves);
  const nodeBuf = device.createBuffer({ size: tree.byteLength, usage: U.STORAGE | U.COPY_DST }); device.queue.writeBuffer(nodeBuf, 0, tree);
  const hitBuf = device.createBuffer({ size: BENCH_WORK.rays * 4, usage: U.STORAGE });
  const pBuf = device.createBuffer({ size: 16, usage: U.UNIFORM | U.COPY_DST }); device.queue.writeBuffer(pBuf, 0, new Uint32Array([leaves, 0, 0, 0]));
  const bg = (pipe, list) => device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: list.map((buffer, binding) => ({ binding, resource: { buffer } })) });
  const computeBG = bg(computePipe, [computeBuf]), copyBG = bg(copyPipe, [copyA, copyB]), raysBG = bg(raysPipe, [nodeBuf, hitBuf, pBuf]);
  return { fillTex, fillPipe, computePipe, copyPipe, raysPipe, computeBG, copyBG, raysBG, buffers: [fillTex, computeBuf, copyA, copyB, nodeBuf, hitBuf, pBuf] };
}

export async function microBench(device, prepared) {
  const t0 = performance.now(), ctx = await (prepared || prepareBench(device));
  const { fillTex, fillPipe, computePipe, copyPipe, raysPipe, computeBG, copyBG, raysBG } = ctx;
  const view = fillTex.createView(), copyGroups = (64 * 1048576) / 16 / 256;
  const work = {
    fill: (enc) => { const p = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] }); p.setPipeline(fillPipe); for (let i = 0; i < 12; i++) p.draw(3); p.end(); },
    compute: (enc) => { const p = enc.beginComputePass(); p.setPipeline(computePipe); p.setBindGroup(0, computeBG); p.dispatchWorkgroups((1 << 18) / 64); p.end(); },
    bandwidth: (enc) => { const p = enc.beginComputePass(); p.setPipeline(copyPipe); p.setBindGroup(0, copyBG); p.dispatchWorkgroups(Math.min(copyGroups, 65535), Math.ceil(copyGroups / 65535)); p.end(); },
    rays: (enc) => { const p = enc.beginComputePass(); p.setPipeline(raysPipe); p.setBindGroup(0, raysBG); p.dispatchWorkgroups(BENCH_WORK.rays / 64); p.end(); },
  };
  const time = async (fn) => { let best = Infinity; for (let k = 0; k < 6; k++) { const enc = device.createCommandEncoder(); fn(enc); await device.queue.onSubmittedWorkDone(); const t = performance.now(); device.queue.submit([enc.finish()]); await device.queue.onSubmittedWorkDone(); if (k > 1) best = Math.min(best, performance.now() - t); } return Math.max(0.05, best); };
  const ms = {};
  for (const k of Object.keys(work)) ms[k] = await time(work[k]);
  for (const x of ctx.buffers) x.destroy();
  return {
    fill: +(BENCH_WORK.fillMpx / ms.fill).toFixed(1), compute: +(BENCH_WORK.computeGop / ms.compute * 1000).toFixed(1),
    bandwidth: +(BENCH_WORK.copyGB / ms.bandwidth * 1000).toFixed(1), rays: +(BENCH_WORK.rays / 1e6 / ms.rays * 1000).toFixed(1),
    units: { fill: 'Mpx/ms', compute: 'Gop/s', bandwidth: 'GB/s', rays: 'Mrays/s' }, ms: Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, +v.toFixed(2)])), totalMs: Math.round(performance.now() - t0),
  };
}
