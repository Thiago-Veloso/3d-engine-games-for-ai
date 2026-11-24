// Sky system: the atmosphere's tables (transmittance, multiple scattering) and the equirect sky texture with its mips and
// irradiance, kept up to date with the sun, the directional lights that scatter in the air, haze and ground albedo.
import { TRANSMITTANCE_WGSL, MULTISCATTER_WGSL, SKY_LUT_WGSL, SKY_MIP_WGSL, IRRADIANCE_WGSL } from './shaders/sky.js';
import { DEG } from '../core/math.js';

const W = 256, H = 128, IRR_W = 32, IRR_H = 16, TW = 256, TH = 64, MSN = 32;
/** Light above the air that makes the sky (the sun's; its direct light on the ground is SKY_INTENSITY * SUN_SHARE). */
export const SKY_INTENSITY = 20;
export const SUN_SHARE = 0.33;
/** Most directional lights (besides the sun) the atmosphere and the shading take. */
export const MAX_DIRECTIONAL = 3;

/** Direction toward elevation / azimuth in degrees (azimuth from north, clockwise; -z is north, +x east). */
export function dirFromAngles(el, az) {
  const e = el * DEG, a = az * DEG;
  return [Math.cos(e) * Math.sin(a), Math.sin(e), -Math.cos(e) * Math.cos(a)];
}

/** Sun direction from environment settings: { sun: { elevation, azimuth } } or { time (hours), north (deg), maxElevation }. */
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

/**
 * The air as the game sets it (env.atmosphere, docs/scene.md), every field optional; the defaults are Earth's clear air.
 * haze multiplies the mie scattering (1 clear, 2 hazy).
 */
export function atmosphereParams(env) {
  const a = env.atmosphere || {}, rgb = (v, d) => (v === undefined ? d : typeof v === 'number' ? [v, v, v] : v);
  const haze = env.haze ?? 1;
  return {
    planet: a.planetRadius ?? 6360e3, top: (a.planetRadius ?? 6360e3) + (a.height ?? 100e3),
    rayleigh: rgb(a.rayleigh, [5.8e-6, 13.5e-6, 33.1e-6]), rayleighHeight: a.rayleighHeight ?? 8000,
    mie: rgb(a.mie, [21e-6, 21e-6, 21e-6]).map((v) => v * haze), mieHeight: a.mieHeight ?? 1200, mieAnisotropy: a.mieAnisotropy ?? 0.76,
    mieExtinction: a.mieExtinction ?? 1.1, absorption: rgb(a.absorption, [0.650e-6, 1.881e-6, 0.085e-6]),
    absorptionHeight: a.absorptionHeight ?? 25000, absorptionWidth: a.absorptionWidth ?? 15000,
  };
}
/** Transmittance of the air from the ground toward a direction (rgb), same model as shaders/sky.js. */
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
/** The planet's shadow on a light seen from the ground: 1 above the horizon, fading to 0 as its disk sets (about 1.2 degrees). */
function horizonFade(dir) { return Math.min(1, Math.max(0, (dir[1] + 0.02) / 0.06)); }

/** Sun light reaching the ground (atmospheric transmittance), same model as the sky shader. */
export function sunColor(dir, A) {
  const T = transmittanceFromGround(dir, A), f = horizonFade(dir);
  return T.map((x) => SKY_INTENSITY * SUN_SHARE * x * f);
}
/** Light of a directional light reaching the ground: through the air (reddened, set below the horizon) when `atmosphere`. */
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
    this.params = gpu.uniform(56 * 4, 'atmosphere'); // struct Atmo (shaders/sky.js)
    const make = (code, label) => d.createComputePipeline({ label, layout: 'auto', compute: { module: d.createShaderModule({ code, label }), entryPoint: 'main' } });
    this.transPipe = make(TRANSMITTANCE_WGSL, 'sky transmittance');
    this.msPipe = make(MULTISCATTER_WGSL, 'sky multiple scattering');
    this.lutPipe = make(SKY_LUT_WGSL, 'sky');
    this.mipPipe = make(SKY_MIP_WGSL, 'sky mips');
    this.irrPipe = make(IRRADIANCE_WGSL, 'sky irradiance');
    this.transBG = d.createBindGroup({ layout: this.transPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.params } }, { binding: 1, resource: this.transmittance.createView() }] });
    this.msBG = d.createBindGroup({ layout: this.msPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.params } },
      { binding: 1, resource: this.transmittance.createView() }, { binding: 2, resource: this.sampler }, { binding: 3, resource: this.multiscatter.createView() }] });
    this.lutBG = d.createBindGroup({ layout: this.lutPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.params } },
      { binding: 1, resource: this.texture.createView({ baseMipLevel: 0, mipLevelCount: 1 }) }, { binding: 2, resource: this.transmittance.createView() },
      { binding: 3, resource: this.multiscatter.createView() }, { binding: 4, resource: this.sampler }] });
    this.mipBGs = [];
    for (let m = 1; m < this.mips; m++) {
      this.mipBGs.push(d.createBindGroup({ layout: this.mipPipe.getBindGroupLayout(0), entries: [
        { binding: 0, resource: this.texture.createView({ baseMipLevel: m - 1, mipLevelCount: 1 }) },
        { binding: 1, resource: this.texture.createView({ baseMipLevel: m, mipLevelCount: 1 }) }] }));
    }
    this.irrBG = d.createBindGroup({ layout: this.irrPipe.getBindGroupLayout(0), entries: [
      { binding: 0, resource: this.texture.createView({ baseMipLevel: 2, mipLevelCount: 1 }) },
      { binding: 1, resource: this.irradiance.createView() }] });
    this.lastKey = ''; this.tableKey = ''; this.updates = 0;
  }
  /**
   * Re-renders the sky when what lights it changed: the air (A: atmosphereParams), the sun (sunDir, energy above the air),
   * other lights that scatter ([{ dir, energy: [r, g, b] }]), ground albedo. A light that turned less than `tolerance`
   * (cosine; about 0.03 degrees) since the last render is not re-rendered, so a day cycle costs a sky render every few
   * frames at most. Records compute passes into the encoder; returns whether it ran.
   */
  update(encoder, sunDir, A, { energy = SKY_INTENSITY, lights = [], albedo = 0.22, tolerance = 0.99999986 } = {}) {
    const tkey = JSON.stringify(A) + albedo.toFixed(4);
    const all = [{ dir: sunDir, energy: [energy, energy, energy] }, ...lights.slice(0, MAX_DIRECTIONAL)];
    const key = tkey + '|' + all.map((l) => l.energy.map((v) => v.toPrecision(4)).join()).join(';');
    const moved = !this.lastDirs || this.lastDirs.length !== all.length || all.some((l, i) => l.dir[0] * this.lastDirs[i][0] + l.dir[1] * this.lastDirs[i][1] + l.dir[2] * this.lastDirs[i][2] < tolerance);
    if (key === this.lastKey && !moved) return false;
    this.lastKey = key; this.lastDirs = all.map((l) => l.dir.slice());
    this.updates++;
    const p = new Float32Array(56);
    p.set([A.planet, A.top, A.rayleighHeight, A.mieHeight, ...A.rayleigh, 0, ...A.mie, A.mieAnisotropy, ...A.absorption, A.mieExtinction,
      A.absorptionHeight, A.absorptionWidth, 0, 0, all.length, 0, albedo, 0], 0);
    all.forEach((l, i) => { p.set([...l.dir, 0], 24 + i * 8); p.set([...l.energy, 0], 28 + i * 8); });
    this.gpu.write(this.params, p);
    const pass = encoder.beginComputePass({ label: 'sky' });
    if (tkey !== this.tableKey) {
      this.tableKey = tkey;
      pass.setPipeline(this.transPipe); pass.setBindGroup(0, this.transBG); pass.dispatchWorkgroups(TW / 8, TH / 8);
      pass.setPipeline(this.msPipe); pass.setBindGroup(0, this.msBG); pass.dispatchWorkgroups(MSN / 8, MSN / 8);
    }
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
