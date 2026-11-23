// Sky system: keeps the atmosphere texture, its mips and irradiance up to date with the sun.
import { SKY_LUT_WGSL, SKY_MIP_WGSL, IRRADIANCE_WGSL } from './shaders/sky.js';
import { DEG } from '../core/math.js';

const W = 256, H = 128, IRR_W = 32, IRR_H = 16;
export const SKY_INTENSITY = 20;

/** Sun direction from environment settings: { sun: { elevation, azimuth } } or { time (hours), north (deg) }. */
export function sunDirection(env) {
  let el, az;
  if (env.sun && env.sun.elevation !== undefined) { el = env.sun.elevation; az = env.sun.azimuth ?? 180; }
  else {
    const h = env.time ?? 15, maxEl = env.maxElevation ?? 62;
    el = maxEl * Math.sin(Math.PI * (h - 6) / 12);
    az = 90 + ((h - 6) / 12) * 180 + (env.north ?? 0);
  }
  el = Math.max(el, -4);
  const e = el * DEG, a = az * DEG;
  return [Math.cos(e) * Math.sin(a), Math.sin(e), -Math.cos(e) * Math.cos(a)];
}

/** Sun light reaching the ground (atmospheric transmittance), same model as the sky shader. */
export function sunColor(dir, haze = 1) {
  const PR = 6360e3, AR = 6420e3, BR = [5.8e-6, 13.5e-6, 33.1e-6], BM = 21e-6 * haze * 1.1;
  const o = [0, PR + 10, 0];
  const b = o[1] * dir[1], c = o[1] * o[1] - AR * AR, t = -b + Math.sqrt(b * b - c);
  let odR = 0, odM = 0; const n = 32, ds = t / n;
  for (let i = 0; i < n; i++) {
    const p = [dir[0] * ds * (i + 0.5), o[1] + dir[1] * ds * (i + 0.5), dir[2] * ds * (i + 0.5)];
    const h = Math.hypot(...p) - PR;
    odR += Math.exp(-h / 8000) * ds; odM += Math.exp(-h / 1200) * ds;
  }
  const horizon = Math.min(1, Math.max(0, (dir[1] + 0.02) / 0.06));
  return BR.map((br) => SKY_INTENSITY * 0.33 * Math.exp(-(br * odR + BM * odM)) * horizon);
}

export class Sky {
  constructor(gpu) {
    this.gpu = gpu;
    const d = gpu.device;
    this.mips = Math.floor(Math.log2(H)) + 1;
    this.texture = d.createTexture({ size: [W, H], format: 'rgba16float', mipLevelCount: this.mips, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC, label: 'sky' });
    this.irradiance = d.createTexture({ size: [IRR_W, IRR_H], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC, label: 'irradiance' });
    this.params = gpu.uniform(32, 'sky params');
    const make = (code) => d.createComputePipeline({ layout: 'auto', compute: { module: d.createShaderModule({ code }), entryPoint: 'main' } });
    this.lutPipe = make(SKY_LUT_WGSL);
    this.mipPipe = make(SKY_MIP_WGSL);
    this.irrPipe = make(IRRADIANCE_WGSL);
    this.lutBG = d.createBindGroup({ layout: this.lutPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.params } }, { binding: 1, resource: this.texture.createView({ baseMipLevel: 0, mipLevelCount: 1 }) }] });
    this.mipBGs = [];
    for (let m = 1; m < this.mips; m++) {
      this.mipBGs.push(d.createBindGroup({ layout: this.mipPipe.getBindGroupLayout(0), entries: [
        { binding: 0, resource: this.texture.createView({ baseMipLevel: m - 1, mipLevelCount: 1 }) },
        { binding: 1, resource: this.texture.createView({ baseMipLevel: m, mipLevelCount: 1 }) }] }));
    }
    this.irrBG = d.createBindGroup({ layout: this.irrPipe.getBindGroupLayout(0), entries: [
      { binding: 0, resource: this.texture.createView({ baseMipLevel: 2, mipLevelCount: 1 }) },
      { binding: 1, resource: this.irradiance.createView() }] });
    this.lastKey = '';
  }
  /** Re-renders the sky when the sun or haze changed. Records compute passes into the encoder. */
  update(encoder, sunDir, haze = 1) {
    const key = sunDir.map((v) => v.toFixed(4)).join(',') + haze;
    if (key === this.lastKey) return false;
    this.lastKey = key;
    this.gpu.write(this.params, new Float32Array([...sunDir, 0, SKY_INTENSITY, haze, 0, 0]));
    const pass = encoder.beginComputePass({ label: 'sky' });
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
