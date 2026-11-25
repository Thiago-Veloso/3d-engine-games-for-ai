import { TRANSMITTANCE_WGSL, MULTISCATTER_WGSL, skyLutWGSL, SKY_MIP_WGSL, IRRADIANCE_WGSL } from './shaders/sky.js';
import { DEG } from '../core/math.js';

const W = 256, H = 128, IRR_W = 32, IRR_H = 16, TW = 256, TH = 64, MSN = 32;
export const SKY_INTENSITY = 20;
export const SUN_SHARE = 0.33;
export const MAX_DIRECTIONAL = 3;

export function dirFromAngles(el, az) {
  const e = el * DEG, a = az * DEG;
  return [Math.cos(e) * Math.sin(a), Math.sin(e), -Math.cos(e) * Math.cos(a)];
}

export function sunDirection(env) {
  let el, az;
  if (env.sun && env.sun.elevation !== undefined) { el = env.sun.elevation; az = env.sun.azimuth ?? 180; }
  else {
    const h = env.time ?? 15, maxEl = env.maxElevation ?? 62;
    el = maxEl * Math.sin(Math.PI * (h - 6) / 12);
    az = 90 + ((h - 6) / 12) * 180 + (env.north ?? 0);
  }
  return dirFromAngles(Math.max(-90, Math.min(90, el)), az);
}

export function atmosphereParams(env) {
  const a = env.atmosphere || {}, rgb = (v, d) => (v === undefined ? d : typeof v === 'number' ? [v, v, v] : v);
  const haze = env.haze ?? 1;
  return {
    planet: a.planetRadius ?? 6360e3, top: (a.planetRadius ?? 6360e3) + (a.height ?? 100e3),
    rayleigh: rgb(a.rayleigh, [5.8e-6, 13.5e-6, 33.1e-6]), rayleighHeight: a.rayleighHeight ?? 8000,
    mie: rgb(a.mie, [21e-6, 21e-6, 21e-6]).map((v) => v * haze), mieHeight: a.mieHeight ?? 1200, mieAnisotropy: a.mieAnisotropy ?? 0.76,
    mieExtinction: a.mieExtinction ?? 1.1, absorption: rgb(a.absorption, [2.0e-6, 1.881e-6, 0.085e-6]),
    absorptionHeight: a.absorptionHeight ?? 25000, absorptionWidth: a.absorptionWidth ?? 15000,
  };
}
export function transmittanceFromGround(dir, A) {
  const PR = A.planet, o = [0, PR + 10, 0];
  const b = o[1] * dir[1], c = o[1] * o[1] - A.top * A.top, t = -b + Math.sqrt(b * b - c);
  let odR = 0, odM = 0, odO = 0; const n = 48, ds = t / n;
  for (let i = 0; i < n; i++) {
    const p = [dir[0] * ds * (i + 0.5), o[1] + dir[1] * ds * (i + 0.5), dir[2] * ds * (i + 0.5)];
    const h = Math.hypot(...p) - PR;
    odR += Math.exp(-Math.max(h, 0) / A.rayleighHeight) * ds; odM += Math.exp(-Math.max(h, 0) / A.mieHeight) * ds;
    odO += Math.max(0, 1 - Math.abs(h - A.absorptionHeight) / Math.max(A.absorptionWidth, 1)) * ds;
  }
  return [0, 1, 2].map((k) => Math.exp(-(A.rayleigh[k] * odR + A.mie[k] * A.mieExtinction * odM + A.absorption[k] * odO)));
}
export const CLOUD_DEFAULTS = { height: 1800, scale: 0.00035, opacity: 0.95, skyLight: 0.36, color: [1, 1, 1], silver: 0.25, thickness: 16, pattern: 1 };
const fract = (x) => x - Math.floor(x);
function hash21(x, y) { let a = fract(x * 123.34), b = fract(y * 456.21); const k = a * (a + 45.32) + b * (b + 45.32); a += k; b += k; return fract(a * b); }
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash21(ix, iy), b = hash21(ix + 1, iy), c = hash21(ix, iy + 1), d = hash21(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm(x, y, oct) { let s = 0, a = 0.5; for (let i = 0; i < oct; i++) { s += a * vnoise(x, y); x = x * 2.03 + 17.1; y = y * 2.03 + 9.2; a *= 0.5; } return s; }
let cloudField = null;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export function cloudDensity(n, cover) { return smooth(1 - cover - 0.05, 1 - cover + 0.35, n); }
export function cloudStats(env, sunDir) {
  const cover = Math.max(0, Math.min(1, env.clouds ?? 0.45)), c = { ...CLOUD_DEFAULTS, ...(env.cloud || {}) };
  const tau = Math.max(0, c.thickness), op = Math.max(0, Math.min(1, c.opacity)), mu = Math.max(sunDir[1], 0.05);
  if (!(cover > 0) || !(op > 0)) return { cover: 0, mean: 0, sun: 1, tau, opacity: op, on: false };
  if (!cloudField) {
    cloudField = new Float32Array(48 * 48);
    for (let j = 0; j < 48; j++) for (let i = 0; i < 48; i++) { const x = i * 1.37 + 0.31, y = j * 1.73 + 0.57; cloudField[j * 48 + i] = fbm(x + fbm(x * 0.5, y * 0.5, 2) * 0.6, y + fbm(x * 0.5, y * 0.5, 2) * 0.6, 4); }
  }
  let m = 0, t = 0;
  for (const n of cloudField) { const d = cloudDensity(n, cover); m += d; t += d * (1 - Math.exp(-tau / mu)); }
  m /= cloudField.length; t /= cloudField.length;
  return { cover, mean: op * m, sun: 1 - op * t, tau, opacity: op, on: true };
}

function horizonFade(dir) { return Math.min(1, Math.max(0, (dir[1] + 0.02) / 0.06)); }

export function sunColor(dir, A) {
  const T = transmittanceFromGround(dir, A), f = horizonFade(dir);
  return T.map((x) => SKY_INTENSITY * SUN_SHARE * x * f);
}
export function directionalColor(dir, rgb, atmosphere, A) {
  if (!atmosphere) return rgb.slice();
  const T = transmittanceFromGround(dir, A), f = horizonFade(dir);
  return rgb.map((x, k) => x * T[k] * f);
}

export class Sky {
  constructor(gpu) {
    this.gpu = gpu;
    const d = gpu.device;
    this.mips = Math.floor(Math.log2(H)) + 1;
    const U = GPUTextureUsage;
    this.texture = d.createTexture({ size: [W, H], format: 'rgba16float', mipLevelCount: this.mips, usage: U.TEXTURE_BINDING | U.STORAGE_BINDING | U.COPY_SRC, label: 'sky' });
    this.irradiance = d.createTexture({ size: [IRR_W, IRR_H], format: 'rgba16float', usage: U.TEXTURE_BINDING | U.STORAGE_BINDING | U.COPY_SRC, label: 'irradiance' });
    this.transmittance = d.createTexture({ size: [TW, TH], format: 'rgba16float', usage: U.TEXTURE_BINDING | U.STORAGE_BINDING, label: 'sky transmittance' });
    this.multiscatter = d.createTexture({ size: [MSN, MSN], format: 'rgba16float', usage: U.TEXTURE_BINDING | U.STORAGE_BINDING, label: 'sky multiple scattering' });
    this.sampler = gpu.sampler({ addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', magFilter: 'linear', minFilter: 'linear' });
    this.params = gpu.uniform(128 * 4, 'atmosphere');
    this.cloudBuf = d.createBuffer({ size: 32, usage: GPUBufferUsage.STORAGE, label: 'sky cloud light' });
    const make = (code, label) => d.createComputePipeline({ label, layout: 'auto', compute: { module: d.createShaderModule({ code, label }), entryPoint: 'main' } });
    this.transPipe = make(TRANSMITTANCE_WGSL, 'sky transmittance');
    this.msPipe = make(MULTISCATTER_WGSL, 'sky multiple scattering');
    this.make = make; this.glow = '';
    this.lutPipe = make(skyLutWGSL(), 'sky');
    this.cloudPipe = this.makeCloud(skyLutWGSL());
    this.mipPipe = make(SKY_MIP_WGSL, 'sky mips');
    this.irrPipe = make(IRRADIANCE_WGSL, 'sky irradiance');
    this.transBG = d.createBindGroup({ layout: this.transPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.params } }, { binding: 1, resource: this.transmittance.createView() }] });
    this.msBG = d.createBindGroup({ layout: this.msPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.params } },
      { binding: 1, resource: this.transmittance.createView() }, { binding: 2, resource: this.sampler }, { binding: 3, resource: this.multiscatter.createView() }] });
    this.lutBindGroup();
    this.mipBGs = [];
    for (let m = 1; m < this.mips; m++) {
      this.mipBGs.push(d.createBindGroup({ layout: this.mipPipe.getBindGroupLayout(0), entries: [
        { binding: 0, resource: this.texture.createView({ baseMipLevel: m - 1, mipLevelCount: 1 }) },
        { binding: 1, resource: this.texture.createView({ baseMipLevel: m, mipLevelCount: 1 }) }] }));
    }
    this.irrBG = d.createBindGroup({ layout: this.irrPipe.getBindGroupLayout(0), entries: [
      { binding: 0, resource: this.texture.createView({ baseMipLevel: 2, mipLevelCount: 1 }) },
      { binding: 1, resource: this.irradiance.createView() }] });
    this.lastKey = ''; this.tableKey = ''; this.updates = 0; this.scale = 1;
  }
  makeCloud(code) {
    return this.gpu.device.createComputePipeline({ label: 'sky cloud light', layout: 'auto', compute: { module: this.gpu.device.createShaderModule({ code, label: 'sky cloud light' }), entryPoint: 'cloudLight' } });
  }
  lutBindGroup() {
    this.cloudBG = this.gpu.device.createBindGroup({ layout: this.cloudPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.params } },
      { binding: 2, resource: this.transmittance.createView() }, { binding: 3, resource: this.multiscatter.createView() }, { binding: 4, resource: this.sampler }, { binding: 6, resource: { buffer: this.cloudBuf } }] });
    this.lutBG = this.gpu.device.createBindGroup({ layout: this.lutPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.params } },
      { binding: 1, resource: this.texture.createView({ baseMipLevel: 0, mipLevelCount: 1 }) }, { binding: 2, resource: this.transmittance.createView() },
      { binding: 3, resource: this.multiscatter.createView() }, { binding: 4, resource: this.sampler }, { binding: 5, resource: { buffer: this.cloudBuf } }] });
  }
  setGlow(code = '', functions = '') {
    const key = code ? code + '\u0000' + functions : '';
    if (key === this.glow) return;
    this.glow = key;
    this.lutPipe = this.make(skyLutWGSL(code, code ? functions : ''), code ? 'sky with glow' : 'sky');
    this.cloudPipe = this.makeCloud(skyLutWGSL(code, code ? functions : ''));
    this.lutBindGroup(); this.lastKey = '';
  }
  update(encoder, sunDir, A, { energy = SKY_INTENSITY, lights = [], albedo = 0.22, tolerance = 0.99999986, scale = 1, user = null, cloud = null } = {}) {
    if (!(Math.abs(Math.log2(scale / this.scale)) <= 1)) this.scale = scale;
    const tkey = JSON.stringify(A) + albedo.toFixed(4);
    const all = [{ dir: sunDir, energy: [energy, energy, energy] }, ...lights.slice(0, MAX_DIRECTIONAL)];
    const userKey = this.glow && user ? Array.from(user).join() : '';
    const cl = cloud && cloud.on && cloud.mean > 0 ? cloud : null, cloudKey = cl ? [cl.mean, cl.tau, ...cl.color].map((v) => v.toPrecision(4)).join() : '';
    const key = tkey + '|' + this.scale + '|' + userKey + '|' + cloudKey + '|' + all.map((l) => l.energy.map((v) => v.toPrecision(4)).join()).join(';');
    const moved = !this.lastDirs || this.lastDirs.length !== all.length || all.some((l, i) => l.dir[0] * this.lastDirs[i][0] + l.dir[1] * this.lastDirs[i][1] + l.dir[2] * this.lastDirs[i][2] < tolerance);
    if (key === this.lastKey && !moved) return false;
    this.lastKey = key; this.lastDirs = all.map((l) => l.dir.slice());
    this.updates++;
    const p = new Float32Array(128);
    p.set([A.planet, A.top, A.rayleighHeight, A.mieHeight, ...A.rayleigh, 0, ...A.mie, A.mieAnisotropy, ...A.absorption, A.mieExtinction,
      A.absorptionHeight, A.absorptionWidth, 0, 0, all.length, this.scale, albedo, 0], 0);
    if (this.glow && user) p.set(Array.from(user).slice(0, 64), 56);
    all.forEach((l, i) => { p.set([...l.dir, 0], 24 + i * 8); p.set([...l.energy.map((v) => v * this.scale), 0], 28 + i * 8); });
    if (cl) { p.set([cl.mean, cl.tau, 0, 1], 120); p.set([...cl.color, 0], 124); }
    this.gpu.write(this.params, p);
    const pass = encoder.beginComputePass({ label: 'sky' });
    if (tkey !== this.tableKey) {
      this.tableKey = tkey;
      pass.setPipeline(this.transPipe); pass.setBindGroup(0, this.transBG); pass.dispatchWorkgroups(TW / 8, TH / 8);
      pass.setPipeline(this.msPipe); pass.setBindGroup(0, this.msBG); pass.dispatchWorkgroups(MSN, MSN);
    }
    if (cl) { pass.setPipeline(this.cloudPipe); pass.setBindGroup(0, this.cloudBG); pass.dispatchWorkgroups(1); }
    pass.setPipeline(this.lutPipe); pass.setBindGroup(0, this.lutBG);
    pass.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8));
    pass.setPipeline(this.mipPipe);
    let w = W, h = H;
    for (const bg of this.mipBGs) { w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); pass.setBindGroup(0, bg); pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); }
    pass.setPipeline(this.irrPipe); pass.setBindGroup(0, this.irrBG);
    pass.dispatchWorkgroups(Math.ceil(IRR_W / 8), Math.ceil(IRR_H / 8));
    pass.end();
    return true;
  }
}
