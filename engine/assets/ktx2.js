// KTX2 container reader: 2D textures with their mip levels in a GPU format (BC, ETC2/EAC, ASTC, or RGBA8), no
// supercompression or zlib (DecompressionStream). BasisLZ and Zstd need a transcoder, which this zero-dependency engine
// does not ship: such files are refused with a clear message (export without supercompression, or give a fallback image).

const ID = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const BC = 'texture-compression-bc', ETC = 'texture-compression-etc2', ASTC = 'texture-compression-astc';

/** vkFormat -> { format (WebGPU), feature (device feature it needs, or null), bw, bh (block size), bytes (per block) }. */
export const KTX2_FORMATS = {};
const add = (vk, format, feature, bw, bh, bytes) => { KTX2_FORMATS[vk] = { format, feature, bw, bh, bytes }; };
add(37, 'rgba8unorm', null, 1, 1, 4); add(43, 'rgba8unorm-srgb', null, 1, 1, 4);
add(131, 'bc1-rgba-unorm', BC, 4, 4, 8); add(132, 'bc1-rgba-unorm-srgb', BC, 4, 4, 8); // BC1 RGB: read as RGBA, alpha 1
add(133, 'bc1-rgba-unorm', BC, 4, 4, 8); add(134, 'bc1-rgba-unorm-srgb', BC, 4, 4, 8);
add(135, 'bc2-rgba-unorm', BC, 4, 4, 16); add(136, 'bc2-rgba-unorm-srgb', BC, 4, 4, 16);
add(137, 'bc3-rgba-unorm', BC, 4, 4, 16); add(138, 'bc3-rgba-unorm-srgb', BC, 4, 4, 16);
add(139, 'bc4-r-unorm', BC, 4, 4, 8); add(140, 'bc4-r-snorm', BC, 4, 4, 8);
add(141, 'bc5-rg-unorm', BC, 4, 4, 16); add(142, 'bc5-rg-snorm', BC, 4, 4, 16);
add(143, 'bc6h-rgb-ufloat', BC, 4, 4, 16); add(144, 'bc6h-rgb-float', BC, 4, 4, 16);
add(145, 'bc7-rgba-unorm', BC, 4, 4, 16); add(146, 'bc7-rgba-unorm-srgb', BC, 4, 4, 16);
add(147, 'etc2-rgb8unorm', ETC, 4, 4, 8); add(148, 'etc2-rgb8unorm-srgb', ETC, 4, 4, 8);
add(149, 'etc2-rgb8a1unorm', ETC, 4, 4, 8); add(150, 'etc2-rgb8a1unorm-srgb', ETC, 4, 4, 8);
add(151, 'etc2-rgba8unorm', ETC, 4, 4, 16); add(152, 'etc2-rgba8unorm-srgb', ETC, 4, 4, 16);
add(153, 'eac-r11unorm', ETC, 4, 4, 8); add(154, 'eac-r11snorm', ETC, 4, 4, 8);
add(155, 'eac-rg11unorm', ETC, 4, 4, 16); add(156, 'eac-rg11snorm', ETC, 4, 4, 16);
[[4, 4], [5, 4], [5, 5], [6, 5], [6, 6], [8, 5], [8, 6], [8, 8], [10, 5], [10, 6], [10, 8], [10, 10], [12, 10], [12, 12]].forEach(([w, h], i) => {
  add(157 + i * 2, `astc-${w}x${h}-unorm`, ASTC, w, h, 16); add(158 + i * 2, `astc-${w}x${h}-unorm-srgb`, ASTC, w, h, 16);
});

/** The same format with the other color encoding (sRGB <-> linear), or null when it has none (BC4/5/6, EAC). */
export function srgbPair(format) {
  if (format.endsWith('-srgb')) return format.slice(0, -5);
  return Object.values(KTX2_FORMATS).some((f) => f.format === format + '-srgb') ? format + '-srgb' : null;
}

/**
 * Parses a KTX2 file. Returns { vkFormat, format, feature, bw, bh, bytes, width, height, levels: [{ width, height, data }],
 * supercompression }. Throws with a clear message for what it cannot read.
 */
export async function parseKtx2(buffer, name = 'ktx2') {
  const u8 = new Uint8Array(buffer), dv = new DataView(buffer);
  if (u8.length < 80 || ID.some((b, i) => u8[i] !== b)) throw new Error(`${name}: not a KTX2 file`);
  const u32 = (o) => dv.getUint32(o, true), u64 = (o) => Number(dv.getBigUint64(o, true));
  const vkFormat = u32(12), width = u32(20), height = u32(24), depth = u32(28), layers = u32(32), faces = u32(36);
  const levelCount = Math.max(1, u32(40)), scheme = u32(44);
  if (vkFormat === 0) throw new Error(`${name}: Basis Universal (vkFormat 0) needs a transcoder, which the engine does not ship. Export BC7/ASTC/ETC2 or RGBA8 KTX2, or give kit.image(..., { fallback: 'x.png' })`);
  const f = KTX2_FORMATS[vkFormat];
  if (!f) throw new Error(`${name}: vkFormat ${vkFormat} is not supported (use BC1-7, ETC2/EAC, ASTC or RGBA8)`);
  if (depth > 1 || layers > 1 || faces > 1) throw new Error(`${name}: only 2D textures are supported (depth ${depth}, layers ${layers}, faces ${faces})`);
  if (scheme === 1 || scheme === 2) throw new Error(`${name}: supercompression ${scheme === 1 ? 'BasisLZ' : 'Zstandard'} needs a transcoder the engine does not ship; export without supercompression (or zlib), or give a fallback image`);
  if (scheme > 3) throw new Error(`${name}: unknown supercompression scheme ${scheme}`);
  const levels = [];
  for (let i = 0; i < levelCount; i++) {
    const o = 80 + i * 24, off = u64(o), len = u64(o + 8);
    let data = u8.subarray(off, off + len);
    if (scheme === 3) data = await inflate(data);
    levels.push({ width: Math.max(1, width >> i), height: Math.max(1, height >> i), data });
  }
  return { vkFormat, ...f, width, height, levels, supercompression: ['none', 'basislz', 'zstd', 'zlib'][scheme] };
}

async function inflate(data) {
  if (typeof DecompressionStream !== 'function') throw new Error('zlib-supercompressed KTX2 needs DecompressionStream');
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
