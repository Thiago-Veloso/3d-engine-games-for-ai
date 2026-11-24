// WebGPU device and resource helpers.
import { reportError } from '../core/validate.js';
export class GPU {
  static async create(canvas) {
    if (!navigator.gpu) throw new Error('WebGPU is not available in this browser. Use a recent Chrome, Edge or Safari on desktop.');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('No WebGPU adapter found.');
    const want = ['timestamp-query', 'texture-compression-bc', 'texture-compression-astc', 'texture-compression-etc2']; // compressed formats: KTX2 images
    const features = want.filter((f) => adapter.features.has(f));
    const device = await adapter.requestDevice({
      requiredFeatures: features,
      requiredLimits: {
        maxStorageBufferBindingSize: Math.min(adapter.limits.maxStorageBufferBindingSize, 512 * 1024 * 1024), maxBufferSize: Math.min(adapter.limits.maxBufferSize, 1024 * 1024 * 1024),
        // headroom above the defaults where the adapter offers it (the main pass uses 16 sampled textures per stage, the default maximum)
        maxSampledTexturesPerShaderStage: Math.min(adapter.limits.maxSampledTexturesPerShaderStage, 32),
        maxStorageBuffersPerShaderStage: Math.min(adapter.limits.maxStorageBuffersPerShaderStage, 16),
      },
    });
    device.lost.then((info) => { if (info.reason !== 'destroyed') reportError('WebGPU device lost: ' + info.message); });
    device.addEventListener('uncapturederror', (e) => reportError('WebGPU error: ' + e.error.message));
    const context = canvas.getContext('webgpu');
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });
    return new GPU(device, context, format, adapter, features);
  }
  constructor(device, context, format, adapter, features) {
    Object.assign(this, { device, context, format, adapter, features: new Set(features) });
    this.samplers = new Map();
  }
  buffer(data, usage, label) {
    const size = Math.max(16, Math.ceil(data.byteLength / 4) * 4);
    const buf = this.device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC, label, mappedAtCreation: true });
    new Uint8Array(buf.getMappedRange()).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    buf.unmap();
    return buf;
  }
  uniform(size, label) { return this.device.createBuffer({ size: Math.ceil(size / 16) * 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label }); }
  write(buf, data, offset = 0) { this.device.queue.writeBuffer(buf, offset, data.buffer, data.byteOffset, data.byteLength); }

  /** Empty RGBA8 texture sized for these mip levels (levels.length mips); fill it with uploadMips. */
  textureFromMips(levels, size, format, label, layers = 1) {
    const tex = this.device.createTexture({
      size: [size, size, layers], format, mipLevelCount: levels.length, label,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    return tex;
  }
  uploadMips(tex, levels, size, layer = 0) {
    let s = size;
    levels.forEach((data, mip) => {
      this.device.queue.writeTexture({ texture: tex, mipLevel: mip, origin: [0, 0, layer] }, data, { bytesPerRow: s * 4, rowsPerImage: s }, [s, s, 1]);
      s = Math.max(1, s >> 1);
    });
  }
  /** 1x1 texture of a constant RGBA8 value. */
  solidTexture(rgba, format = 'rgba8unorm', layers = 1) {
    const tex = this.device.createTexture({ size: [1, 1, layers], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    for (let l = 0; l < layers; l++) this.device.queue.writeTexture({ texture: tex, origin: [0, 0, l] }, new Uint8Array(rgba), { bytesPerRow: 4 }, [1, 1, 1]);
    return tex;
  }
  sampler(desc) {
    const key = JSON.stringify(desc);
    if (!this.samplers.has(key)) this.samplers.set(key, this.device.createSampler(desc));
    return this.samplers.get(key);
  }
}

/** Float32 -> Float16 bits (for r16float textures). */
export function toHalf(f32) {
  const out = new Uint16Array(f32.length), fv = new Float32Array(1), iv = new Uint32Array(fv.buffer);
  for (let i = 0; i < f32.length; i++) {
    fv[0] = f32[i]; const x = iv[0];
    const sign = (x >>> 16) & 0x8000, exp = ((x >>> 23) & 0xff) - 127 + 15, mant = x & 0x7fffff;
    if (exp <= 0) out[i] = sign; else if (exp >= 31) out[i] = sign | 0x7c00; else out[i] = sign | (exp << 10) | (mant >>> 13);
  }
  return out;
}
