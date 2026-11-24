#!/usr/bin/env node
// Writes the engine's import test files into games/sandbox/media/ (zero dependencies; JPEG and WebP are encoded by the
// headless Chrome the CLI already uses): PNG/JPEG/WebP textures, KTX2 (BC1, ASTC 4x4, RGBA8, RGBA8 zlib), a GLB with
// every feature the glTF loader reads, a .gltf + .bin with external and data-URI images, a WAV sound, and a skinned
// walker with walk, idle and wave clips (cli/lib/walker-glb.mjs).
// Usage: node cli/make-test-media.mjs [--out games/sandbox/media] [--only walker]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { encodePng } from './lib/png.mjs';
import { launch } from './lib/chrome.mjs';
import { buildWalker } from './lib/walker-glb.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outArg = process.argv.indexOf('--out');
const OUT = path.resolve(outArg > 0 ? process.argv[outArg + 1] : path.join(ROOT, 'games/sandbox/media'));
fs.mkdirSync(OUT, { recursive: true });
const write = (name, data) => { fs.writeFileSync(path.join(OUT, name), data); console.log(name.padEnd(28), data.length, 'bytes'); };

// ---------------- images (RGBA8 arrays) ----------------
const img = (w, h, fn) => { const d = new Uint8Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(fn(x, y).map((v) => Math.max(0, Math.min(255, Math.round(v)))), (y * w + x) * 4); return { width: w, height: h, data: d }; };
const hash = (x, y) => { let h = (x * 374761393 + y * 668265263) >>> 0; h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
// bricks: height 1 on the brick, 0 in the mortar, bevelled edges; rows of 4 bricks, every other row offset
const S = 256, BW = 64, BH = 32, M = 4;
function brickAt(x, y) {
  const row = Math.floor(y / BH), ox = (row % 2) * (BW / 2), bx = Math.floor(((x + ox) % S) / BW);
  const lx = (x + ox) % BW, ly = y % BH, e = Math.min(lx, BW - 1 - lx, ly, BH - 1 - ly);
  return { h: Math.max(0, Math.min(1, (e - M / 2) / 3)), id: hash(bx + row * 7, row) };
}
const brickAlbedo = img(S, S, (x, y) => {
  const { h, id } = brickAt(x, y), n = hash(x, y) * 18 - 9;
  return h > 0 ? [150 + id * 50 + n, 62 + id * 22 + n, 44 + id * 12 + n, 255] : [176 + n, 170 + n, 158 + n, 255];
});
const heightAt = (x, y) => brickAt((x + S) % S, (y + S) % S).h;
// OpenGL / glTF convention: green points toward the top of the image
const brickNormal = img(S, S, (x, y) => {
  const dx = (heightAt(x + 1, y) - heightAt(x - 1, y)) * 2.5, dy = (heightAt(x, y + 1) - heightAt(x, y - 1)) * 2.5;
  const n = [-dx, dy, 1], l = Math.hypot(...n);
  return [(n[0] / l * 0.5 + 0.5) * 255, (n[1] / l * 0.5 + 0.5) * 255, (n[2] / l * 0.5 + 0.5) * 255, 255];
});
const brickRough = img(S, S, (x, y) => { const v = (brickAt(x, y).h > 0 ? 0.55 : 0.95) * 255 + hash(x + 3, y) * 20; return [v, v, v, 255]; });
const brickAo = img(S, S, (x, y) => { const v = (0.45 + 0.55 * Math.min(1, brickAt(x, y).h * 1.5)) * 255; return [v, v, v, 255]; });
// glTF metallicRoughness (G roughness, B metallic) and a packed ORM (R occlusion too)
const brickMR = img(S, S, (x, y) => [0, brickRough.data[(y * S + x) * 4], 0, 255]);
const brickORM = img(S, S, (x, y) => [brickAo.data[(y * S + x) * 4], brickRough.data[(y * S + x) * 4], 0, 255]);
// checker for KTX2 (colored, with a gradient so mips are visible)
const checker = img(128, 128, (x, y) => {
  const c = ((x >> 4) + (y >> 4)) % 2;
  return c ? [40 + x, 120, 200 - y, 255] : [235, 220 - x, 60 + y, 255];
});
// emissive: glowing stripes; leaf: an alpha cutout
const glow = img(64, 64, (x, y) => (Math.floor(y / 8) % 2 ? [255, 160, 40, 255] : [30, 10, 0, 255]));
const leaf = img(128, 128, (x, y) => {
  const u = (x - 64) / 64, v = (y - 64) / 64, inside = u * u * 2.2 + v * v * 0.9 < 0.8 && Math.abs(u) + Math.abs(v) < 1.1;
  return [70 + 60 * (1 - Math.abs(u)), 130 + 50 * (1 - Math.abs(v)), 50, inside ? 255 : 0];
});

// ---------------- KTX2 ----------------
function downsample(im) {
  const w = Math.max(1, im.width >> 1), h = Math.max(1, im.height >> 1);
  return img(w, h, (x, y) => [0, 1, 2, 3].map((c) => {
    let s = 0; for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) s += im.data[(Math.min(im.height - 1, y * 2 + dy) * im.width + Math.min(im.width - 1, x * 2 + dx)) * 4 + c];
    return s / 4;
  }));
}
const mipChain = (im) => { const l = [im]; while (l[l.length - 1].width > 1 || l[l.length - 1].height > 1) l.push(downsample(l[l.length - 1])); return l; };
const px = (im, x, y) => { const o = (Math.min(im.height - 1, y) * im.width + Math.min(im.width - 1, x)) * 4; return [...im.data.subarray(o, o + 4)]; };
const to565 = ([r, g, b]) => ((Math.round(r / 255 * 31) << 11) | (Math.round(g / 255 * 63) << 5) | Math.round(b / 255 * 31));
const from565 = (c) => [((c >> 11) & 31) * 255 / 31, ((c >> 5) & 63) * 255 / 63, (c & 31) * 255 / 31];
/** BC1: per 4x4 block, endpoints = darkest and brightest texel, 4-color mode, nearest palette index. */
function encodeBC1(im) {
  const bx = Math.ceil(im.width / 4), by = Math.ceil(im.height / 4), out = Buffer.alloc(bx * by * 8);
  for (let j = 0; j < by; j++) for (let i = 0; i < bx; i++) {
    const t = []; for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) t.push(px(im, i * 4 + x, j * 4 + y));
    const lum = (c) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
    let lo = t[0], hi = t[0]; for (const c of t) { if (lum(c) < lum(lo)) lo = c; if (lum(c) > lum(hi)) hi = c; }
    let c0 = to565(hi), c1 = to565(lo);
    if (c0 === c1) { if (c1 > 0) c1--; else c0++; }
    if (c0 < c1) [c0, c1] = [c1, c0];
    const a = from565(c0), b = from565(c1), pal = [a, b, a.map((v, k) => (2 * v + b[k]) / 3), a.map((v, k) => (v + 2 * b[k]) / 3)];
    let bits = 0;
    t.forEach((c, k) => { let best = 0, bd = Infinity; pal.forEach((p, q) => { const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (d < bd) { bd = d; best = q; } }); bits |= best << (k * 2); });
    const o = (j * bx + i) * 8; out.writeUInt16LE(c0, o); out.writeUInt16LE(c1, o + 2); out.writeUInt32LE(bits >>> 0, o + 4);
  }
  return out;
}
/** ASTC 4x4 with void-extent blocks: each 4x4 block one constant color (its average). Valid ASTC, mosaic-like. */
function encodeASTCConst(im) {
  const bx = Math.ceil(im.width / 4), by = Math.ceil(im.height / 4), out = Buffer.alloc(bx * by * 16);
  for (let j = 0; j < by; j++) for (let i = 0; i < bx; i++) {
    const s = [0, 0, 0, 0]; for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) px(im, i * 4 + x, j * 4 + y).forEach((v, k) => { s[k] += v / 16; });
    const o = (j * bx + i) * 16;
    Buffer.from([0xfc, 0xfd, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]).copy(out, o);
    s.forEach((v, k) => out.writeUInt16LE(Math.round(v / 255 * 65535), o + 8 + k * 2));
  }
  return out;
}
/** KTX2 file: levels (largest first, each a Buffer), vkFormat, block info for the DFD; scheme 3 compresses with zlib. */
function ktx2({ vkFormat, width, height, levels, model, bw = 1, bh = 1, bytes, srgb = false, zlibbed = false }) {
  const n = levels.length, data = levels.map((l) => (zlibbed ? zlib.deflateSync(l) : l));
  // DFD: one basic descriptor block with one sample (enough for readers that check it)
  const dfd = Buffer.alloc(4 + 24 + 16);
  dfd.writeUInt32LE(dfd.length, 0);
  dfd.writeUInt32LE(0, 4); dfd.writeUInt16LE(2, 8); dfd.writeUInt16LE(24 + 16, 10);
  dfd.writeUInt8(model, 12); dfd.writeUInt8(1, 13); dfd.writeUInt8(srgb ? 2 : 1, 14); dfd.writeUInt8(0, 15);
  dfd.writeUInt8(bw - 1, 16); dfd.writeUInt8(bh - 1, 17); dfd.writeUInt8(0, 18); dfd.writeUInt8(0, 19);
  dfd.writeUInt8(bytes, 20);
  dfd.writeUInt16LE(0, 28); dfd.writeUInt8(bytes * 8 - 1, 30); dfd.writeUInt8(0, 31); dfd.writeUInt32LE(0xffffffff, 40);
  const headerLen = 80 + n * 24, dfdOff = headerLen;
  let off = Math.ceil((dfdOff + dfd.length) / 16) * 16;
  const offsets = new Array(n);
  for (let i = n - 1; i >= 0; i--) { offsets[i] = off; off = Math.ceil((off + data[i].length) / 16) * 16; } // smallest level first in the file
  const file = Buffer.alloc(off);
  Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]).copy(file, 0);
  [vkFormat, 1, width, height, 0, 0, 1, n, zlibbed ? 3 : 0].forEach((v, i) => file.writeUInt32LE(v, 12 + i * 4));
  file.writeUInt32LE(dfdOff, 48); file.writeUInt32LE(dfd.length, 52); file.writeUInt32LE(0, 56); file.writeUInt32LE(0, 60);
  for (let i = 0; i < n; i++) {
    file.writeBigUInt64LE(BigInt(offsets[i]), 80 + i * 24); file.writeBigUInt64LE(BigInt(data[i].length), 88 + i * 24); file.writeBigUInt64LE(BigInt(levels[i].length), 96 + i * 24);
    data[i].copy(file, offsets[i]);
  }
  dfd.copy(file, dfdOff);
  return file;
}

// ---------------- glTF builder ----------------
class Gltf {
  constructor() {
    this.json = { asset: { version: '2.0', generator: 'motor make-test-media' }, scene: 0, scenes: [{ name: 'test', nodes: [] }], nodes: [], meshes: [], materials: [], textures: [], images: [], samplers: [{}], accessors: [], bufferViews: [], buffers: [] };
    this.chunks = []; this.length = 0;
  }
  view(buf, opts = {}) {
    const pad = (4 - (this.length % 4)) % 4; if (pad) { this.chunks.push(Buffer.alloc(pad)); this.length += pad; }
    const b = Buffer.from(buf.buffer ? Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength) : buf);
    this.json.bufferViews.push({ buffer: 0, byteOffset: this.length, byteLength: b.length, ...opts });
    this.chunks.push(b); this.length += b.length;
    return this.json.bufferViews.length - 1;
  }
  accessor(arr, type, opts = {}) {
    const comp = arr instanceof Float32Array ? 5126 : arr instanceof Uint32Array ? 5125 : arr instanceof Uint16Array ? 5123 : arr instanceof Uint8Array ? 5121 : arr instanceof Int16Array ? 5122 : 5120;
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type], count = arr.length / size;
    const a = { bufferView: opts.view ?? this.view(arr), componentType: comp, count, type, ...(opts.normalized ? { normalized: true } : {}), ...(opts.byteOffset ? { byteOffset: opts.byteOffset } : {}) };
    if (opts.count) a.count = opts.count;
    if (type === 'VEC3' && opts.minmax !== false && comp === 5126) {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < a.count; i++) for (let k = 0; k < 3; k++) { const v = opts.source ? opts.source[i * 3 + k] : arr[i * 3 + k]; min[k] = Math.min(min[k], v); max[k] = Math.max(max[k], v); }
      a.min = min; a.max = max;
    }
    if (type === 'SCALAR' && opts.minmax) { a.min = [Math.min(...arr)]; a.max = [Math.max(...arr)]; }
    this.json.accessors.push(a);
    return this.json.accessors.length - 1;
  }
  texture(bytes, mime, opts = {}) {
    if (opts.uri) this.json.images.push({ uri: opts.uri, ...(opts.name ? { name: opts.name } : {}) });
    else this.json.images.push({ bufferView: this.view(bytes), mimeType: mime });
    this.json.textures.push({ source: this.json.images.length - 1, sampler: 0 });
    return this.json.textures.length - 1;
  }
  material(m) { this.json.materials.push(m); return this.json.materials.length - 1; }
  mesh(name, primitives) { this.json.meshes.push({ name, primitives }); return this.json.meshes.length - 1; }
  node(n, root = false) { this.json.nodes.push(n); const i = this.json.nodes.length - 1; if (root) this.json.scenes[0].nodes.push(i); return i; }
  /** Standard primitive from a geometry { pos, nrm, uv, idx } (+ extra attributes). */
  prim(g, material, extra = {}) {
    const attributes = { POSITION: this.accessor(new Float32Array(g.pos), 'VEC3') };
    if (g.nrm) attributes.NORMAL = this.accessor(new Float32Array(g.nrm), 'VEC3', { minmax: false });
    if (g.uv) attributes.TEXCOORD_0 = this.accessor(new Float32Array(g.uv), 'VEC2');
    Object.assign(attributes, extra);
    const p = { attributes, material };
    if (g.idx) p.indices = this.accessor(g.idx.length > 65535 ? new Uint32Array(g.idx) : new Uint16Array(g.idx), 'SCALAR');
    return p;
  }
  bin() { return Buffer.concat(this.chunks); }
  glb() {
    this.json.buffers = [{ byteLength: this.length }];
    const json = Buffer.from(JSON.stringify(this.json)), jp = Buffer.alloc((4 - (json.length % 4)) % 4, 0x20);
    const bin = this.bin(), bp = Buffer.alloc((4 - (bin.length % 4)) % 4);
    const total = 12 + 8 + json.length + jp.length + 8 + bin.length + bp.length, head = Buffer.alloc(12);
    head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(total, 8);
    const ch = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(type, 4); return b; };
    return Buffer.concat([head, ch(json.length + jp.length, 0x4e4f534a), json, jp, ch(bin.length + bp.length, 0x004e4942), bin, bp]);
  }
}

// ---------------- geometry ----------------
function box(w, h, d) {
  const g = { pos: [], nrm: [], uv: [], idx: [] };
  const face = (n, u, v) => {
    const b = g.pos.length / 3;
    for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      g.pos.push(...[0, 1, 2].map((k) => (n[k] * [w, h, d][k] + u[k] * s * [w, h, d][k] + v[k] * t * [w, h, d][k]) / 2));
      const su = Math.abs(u[0]) * w + Math.abs(u[1]) * h + Math.abs(u[2]) * d, sv = Math.abs(v[0]) * w + Math.abs(v[1]) * h + Math.abs(v[2]) * d;
      g.nrm.push(...n); g.uv.push((s + 1) / 2 * su, (1 - t) / 2 * sv); // uv in meters (textures tile per meter)
    }
    g.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  face([0, 0, 1], [1, 0, 0], [0, 1, 0]); face([0, 0, -1], [-1, 0, 0], [0, 1, 0]); face([1, 0, 0], [0, 0, -1], [0, 1, 0]);
  face([-1, 0, 0], [0, 0, 1], [0, 1, 0]); face([0, 1, 0], [1, 0, 0], [0, 0, -1]); face([0, -1, 0], [1, 0, 0], [0, 0, 1]);
  return g;
}
function sphere(r, ws = 32, hs = 20) {
  const g = { pos: [], nrm: [], uv: [], idx: [] };
  for (let j = 0; j <= hs; j++) for (let i = 0; i <= ws; i++) {
    const th = j / hs * Math.PI, ph = i / ws * Math.PI * 2, n = [Math.sin(th) * Math.cos(ph), Math.cos(th), -Math.sin(th) * Math.sin(ph)];
    g.pos.push(...n.map((x) => x * r)); g.nrm.push(...n); g.uv.push(i / ws, j / hs);
  }
  for (let j = 0; j < hs; j++) for (let i = 0; i < ws; i++) { const a = j * (ws + 1) + i, b = a + ws + 1; g.idx.push(a, b, a + 1, a + 1, b, b + 1); }
  return g;
}
function cylinder(r, h, seg = 16, rings = 8) {
  const g = { pos: [], nrm: [], uv: [], idx: [] };
  for (let j = 0; j <= rings; j++) for (let i = 0; i <= seg; i++) {
    const a = i / seg * Math.PI * 2, n = [Math.cos(a), 0, -Math.sin(a)];
    g.pos.push(n[0] * r, j / rings * h, n[2] * r); g.nrm.push(...n); g.uv.push(i / seg, 1 - j / rings);
  }
  for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) { const a = j * (seg + 1) + i, b = a + seg + 1; g.idx.push(a, a + 1, b, a + 1, b + 1, b); }
  return g;
}
const quad = (w, h) => ({ pos: [-w / 2, 0, 0, w / 2, 0, 0, w / 2, h, 0, -w / 2, h, 0], nrm: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], uv: [0, 1, 1, 1, 1, 0, 0, 0], idx: [0, 1, 2, 0, 2, 3] });
const quatAxis = (axis, deg) => { const a = deg * Math.PI / 360, s = Math.sin(a), l = Math.hypot(...axis); return [axis[0] / l * s, axis[1] / l * s, axis[2] / l * s, Math.cos(a)]; };

// ---------------- write ----------------
// --only walker: just the skeletal animation test model (no browser needed)
if (process.argv.includes('--only') && process.argv[process.argv.indexOf('--only') + 1] === 'walker') { write('walker.glb', buildWalker(Gltf)); process.exit(0); }
write('walker.glb', buildWalker(Gltf));
const png = (im) => encodePng(im);
const pngs = { albedo: png(brickAlbedo), normal: png(brickNormal), rough: png(brickRough), ao: png(brickAo), mr: png(brickMR), orm: png(brickORM), checker: png(checker), glow: png(glow), leaf: png(leaf) };
write('brick-albedo.png', pngs.albedo); write('brick-normal.png', pngs.normal); write('brick-rough.png', pngs.rough); write('brick-ao.png', pngs.ao);
write('checker.png', pngs.checker);

// JPEG and WebP through the browser's own encoders
{
  const page = await launch({ width: 200, height: 200 });
  try {
    const enc = async (p, type) => {
      const b64 = await page.evaluate(`(async () => { const b = await createImageBitmap(new Blob([Uint8Array.from(atob('${p.toString('base64')}'), (c) => c.charCodeAt(0))], { type: 'image/png' }));
        const c = new OffscreenCanvas(b.width, b.height); c.getContext('2d').drawImage(b, 0, 0);
        const out = await c.convertToBlob({ type: '${type}', quality: 0.9 }); if (out.type !== '${type}') throw new Error('no ${type} encoder');
        const u = new Uint8Array(await out.arrayBuffer()); let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); })()`);
      return Buffer.from(b64, 'base64');
    };
    write('brick-albedo.jpg', await enc(pngs.albedo, 'image/jpeg'));
    write('checker.webp', await enc(pngs.checker, 'image/webp'));
  } finally { await page.close(); }
}

const lv = mipChain(checker);
write('checker-bc1.ktx2', ktx2({ vkFormat: 132, width: 128, height: 128, levels: lv.map(encodeBC1), model: 128, bw: 4, bh: 4, bytes: 8, srgb: true }));
write('checker-astc.ktx2', ktx2({ vkFormat: 158, width: 128, height: 128, levels: lv.map(encodeASTCConst), model: 162, bw: 4, bh: 4, bytes: 16, srgb: true }));
write('checker-rgba.ktx2', ktx2({ vkFormat: 43, width: 128, height: 128, levels: [Buffer.from(checker.data)], model: 1, bytes: 4, srgb: true }));
write('checker-rgba-zlib.ktx2', ktx2({ vkFormat: 43, width: 128, height: 128, levels: lv.map((l) => Buffer.from(l.data)), model: 1, bytes: 4, srgb: true, zlibbed: true }));

// ---------- test-model.glb: every feature the loader reads ----------
{
  const g = new Gltf();
  g.json.extensionsUsed = ['KHR_materials_emissive_strength', 'KHR_texture_transform', 'KHR_lights_punctual', 'KHR_mesh_quantization'];
  g.json.extensionsRequired = ['KHR_mesh_quantization'];
  const tAlbedo = g.texture(pngs.albedo, 'image/png'), tNormal = g.texture(pngs.normal, 'image/png'), tMR = g.texture(pngs.mr, 'image/png');
  const tAo = g.texture(pngs.ao, 'image/png'), tOrm = g.texture(pngs.orm, 'image/png'), tGlow = g.texture(pngs.glow, 'image/png'), tLeaf = g.texture(pngs.leaf, 'image/png');
  const xf = { extensions: { KHR_texture_transform: { scale: [2, 2] } } };
  const mBrick = g.material({ name: 'brick', pbrMetallicRoughness: { baseColorTexture: { index: tAlbedo, ...xf }, metallicRoughnessTexture: { index: tMR, ...xf }, metallicFactor: 0 },
    normalTexture: { index: tNormal, scale: 1.2, ...xf }, occlusionTexture: { index: tAo, ...xf } });
  const mPacked = g.material({ name: 'brick packed orm', pbrMetallicRoughness: { baseColorTexture: { index: tAlbedo }, metallicRoughnessTexture: { index: tOrm } }, occlusionTexture: { index: tOrm }, normalTexture: { index: tNormal } });
  const mGold = g.material({ name: 'gold', pbrMetallicRoughness: { baseColorFactor: [1.0, 0.71, 0.29, 1], metallicFactor: 1, roughnessFactor: 0.3 } });
  const mGlow = g.material({ name: 'glow', pbrMetallicRoughness: { baseColorFactor: [0.1, 0.1, 0.1, 1], metallicFactor: 0 }, emissiveFactor: [1, 1, 1],
    emissiveTexture: { index: tGlow }, extensions: { KHR_materials_emissive_strength: { emissiveStrength: 3 } } });
  const mLeaf = g.material({ name: 'leaf', pbrMetallicRoughness: { baseColorTexture: { index: tLeaf }, metallicFactor: 0, roughnessFactor: 0.7 }, alphaMode: 'MASK', alphaCutoff: 0.5, doubleSided: true });
  const mPaint = g.material({ name: 'vertex paint', pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.6 } });
  const mSkin = g.material({ name: 'arm', pbrMetallicRoughness: { baseColorFactor: [0.35, 0.55, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.45 } });

  // pedestal: brick box (separate occlusion + metallicRoughness: composed) with an interleaved position+normal buffer view
  const b = box(1.6, 0.8, 1.6), nV = b.pos.length / 3, inter = new Float32Array(nV * 6);
  for (let i = 0; i < nV; i++) inter.set([...b.pos.slice(i * 3, i * 3 + 3), ...b.nrm.slice(i * 3, i * 3 + 3)], i * 6);
  const iv = g.view(inter, { byteStride: 24, target: 34962 });
  const pedestal = { attributes: { POSITION: g.accessor(inter, 'VEC3', { view: iv, count: nV, source: b.pos }), NORMAL: g.accessor(inter, 'VEC3', { view: iv, byteOffset: 12, count: nV, minmax: false }),
    TEXCOORD_0: g.accessor(new Float32Array(b.uv), 'VEC2') }, indices: g.accessor(new Uint16Array(b.idx), 'SCALAR'), material: mBrick };
  // a second primitive in the same mesh: a packed-ORM slab on top, texcoords quantized (unsigned short normalized)
  const slab = box(1.2, 0.1, 1.2); slab.pos = slab.pos.map((v, i) => (i % 3 === 1 ? v + 0.45 : v));
  const qUv = Uint16Array.from(slab.uv.map((v) => Math.round(Math.min(1, v / 1.2) * 65535)));
  const slabPrim = g.prim({ ...slab, uv: null }, mPacked, { TEXCOORD_0: g.accessor(qUv, 'VEC2', { normalized: true }) });
  const mPed = g.mesh('pedestal', [pedestal, slabPrim]);
  const nPed = g.node({ name: 'pedestal', mesh: mPed, translation: [0, 0.4, 0] }, true);

  // gold sphere as a child: rotation + non-uniform scale; its positions get a sparse edit (a few vertices pushed out)
  const s = sphere(0.35);
  const sp = g.prim(s, mGold);
  const sparseIdx = Uint16Array.from([0, 1, 2, 3, 4, 5]), sparseVal = new Float32Array(sparseIdx.length * 3);
  for (let k = 0; k < sparseIdx.length; k++) sparseVal.set(s.pos.slice(sparseIdx[k] * 3, sparseIdx[k] * 3 + 3).map((v) => v * 1.25), k * 3);
  g.json.accessors[sp.attributes.POSITION].sparse = { count: sparseIdx.length, indices: { bufferView: g.view(sparseIdx), componentType: 5123 }, values: { bufferView: g.view(sparseVal) } };
  g.json.accessors[sp.attributes.POSITION].max[1] *= 1.25;
  const nGold = g.node({ name: 'statue', mesh: g.mesh('gold ball', [sp]), translation: [0, 0.85, 0], rotation: quatAxis([0, 0, 1], 20), scale: [1, 1.3, 1] });
  g.json.nodes[nPed].children = [nGold];

  // emissive cube (texture * factor * strength) with a point light
  g.json.extensions = { KHR_lights_punctual: { lights: [{ name: 'glow light', type: 'point', color: [1, 0.6, 0.2], intensity: 5, range: 6 }] } };
  const nGlow = g.node({ name: 'emitter', mesh: g.mesh('glow cube', [g.prim(box(0.3, 0.3, 0.3), mGlow)]), translation: [1.2, 0.3, 0.6], extensions: { KHR_lights_punctual: { light: 0 } } }, true);

  // alpha-tested leaves (double sided), two crossed quads
  const q1 = quad(0.9, 0.9), q2 = { ...quad(0.9, 0.9), pos: quad(0.9, 0.9).pos.map((v, i) => (i % 3 === 0 ? 0 : i % 3 === 2 ? quad(0.9, 0.9).pos[i - 2] : v)), nrm: [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0] };
  g.node({ name: 'leaves', mesh: g.mesh('leaf cards', [g.prim(q1, mLeaf), g.prim(q2, mLeaf)]), translation: [-1.2, 0, 0.5] }, true);

  // crystal: no normals (flat normals made by the loader), no indices, vertex colors as normalized unsigned bytes
  const tip = [0, 0.9, 0], base = [[0.25, 0, 0], [-0.15, 0, 0.22], [-0.15, 0, -0.22]], cpos = [], ccol = [];
  const cols = [[255, 80, 80, 255], [80, 255, 120, 255], [90, 140, 255, 255], [250, 230, 90, 255]];
  for (let i = 0; i < 3; i++) { cpos.push(...base[i], ...base[(i + 1) % 3], ...tip); for (let k = 0; k < 3; k++) ccol.push(...cols[i]); }
  cpos.push(...base[0], ...base[2], ...base[1]); for (let k = 0; k < 3; k++) ccol.push(...cols[3]);
  g.node({ name: 'crystal', mesh: g.mesh('crystal', [{ attributes: { POSITION: g.accessor(new Float32Array(cpos), 'VEC3'), COLOR_0: g.accessor(Uint8Array.from(ccol), 'VEC4', { normalized: true }) }, material: mPaint }]),
    translation: [1.2, 0, -0.6] }, true);
  // ribbon: a triangle strip
  const rpos = []; for (let i = 0; i <= 8; i++) rpos.push(-0.8 + i * 0.2, 0.25 + Math.sin(i * 0.8) * 0.05, -1.1, -0.8 + i * 0.2, 0.05 + Math.sin(i * 0.8) * 0.05, -1.1); // top, bottom: counter-clockwise from +z
  const rnrm = []; for (let i = 0; i < rpos.length / 3; i++) rnrm.push(0, 0, 1);
  g.node({ name: 'ribbon', mesh: g.mesh('ribbon', [{ attributes: { POSITION: g.accessor(new Float32Array(rpos), 'VEC3'), NORMAL: g.accessor(new Float32Array(rnrm), 'VEC3', { minmax: false }) }, mode: 5, material: mGold }]) }, true);

  // skinned arm: 2 joints, rest pose bent 35 degrees at the elbow, joints as unsigned bytes
  const arm = cylinder(0.09, 1.0, 14, 10), jn = [], wt = [];
  for (let i = 0; i < arm.pos.length / 3; i++) { const h = arm.pos[i * 3 + 1], w1 = Math.max(0, Math.min(1, (h - 0.4) / 0.2)); jn.push(0, 1, 0, 0); wt.push(1 - w1, w1, 0, 0); }
  const armPrim = g.prim(arm, mSkin, { JOINTS_0: g.accessor(Uint8Array.from(jn), 'VEC4'), WEIGHTS_0: g.accessor(new Float32Array(wt), 'VEC4') });
  const nArmRoot = g.node({ name: 'arm-root', translation: [-0.6, 0.8, -0.6] }, true);
  const nElbow = g.node({ name: 'arm-elbow', translation: [0, 0.5, 0], rotation: quatAxis([0, 0, 1], 35) });
  g.json.nodes[nArmRoot].children = [nElbow];
  // inverse bind matrices: the joints' world transforms in the bind pose (root at the arm-root, elbow 0.5 m up, straight)
  const ibm = new Float32Array(32); ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.6, -0.8, 0.6, 1], 0); ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.6, -1.3, 0.6, 1], 16);
  g.json.skins = [{ name: 'arm skin', joints: [nArmRoot, nElbow], inverseBindMatrices: g.accessor(ibm, 'MAT4'), skeleton: nArmRoot }];
  // the skinned mesh's vertices are in the bind space (model space here: the arm stands at the arm-root)
  arm.pos = arm.pos.map((v, i) => v + [-0.6, 0.8, -0.6][i % 3]);
  g.json.accessors[armPrim.attributes.POSITION] = { ...g.json.accessors[armPrim.attributes.POSITION], bufferView: g.view(new Float32Array(arm.pos)),
    min: [-0.69, 0.8, -0.69], max: [-0.51, 1.8, -0.51] };
  g.node({ name: 'arm', mesh: g.mesh('arm', [armPrim]), skin: 0 }, true);

  // camera
  g.json.cameras = [{ name: 'view', type: 'perspective', perspective: { yfov: 0.8, znear: 0.1, aspectRatio: 1.6 } }];
  g.node({ name: 'camera', camera: 0, translation: [0, 1.5, 4] }, true);

  // animations: LINEAR rotation, CUBICSPLINE translation, STEP rotation; a second clip
  const t3 = new Float32Array([0, 1, 2]);
  const rot = new Float32Array([...quatAxis([0, 1, 0], 0), ...quatAxis([0, 1, 0], 180), ...quatAxis([0, 1, 0], 360)]);
  const cub = new Float32Array([0, 0, 0, 1.2, 0.3, 0.6, 0, 1, 0, /**/ 0, 0, 0, 1.2, 0.8, 0.6, 0, 0, 0, /**/ 0, -1, 0, 1.2, 0.3, 0.6, 0, 0, 0]);
  const step = new Float32Array([...quatAxis([0, 0, 1], 35), ...quatAxis([0, 0, 1], 70), ...quatAxis([0, 0, 1], 35)]);
  const inT = g.accessor(t3, 'SCALAR', { minmax: true });
  g.json.animations = [
    { name: 'idle', samplers: [{ input: inT, output: g.accessor(rot, 'VEC4'), interpolation: 'LINEAR' }, { input: inT, output: g.accessor(cub, 'VEC3', { minmax: false }), interpolation: 'CUBICSPLINE' },
      { input: inT, output: g.accessor(step, 'VEC4'), interpolation: 'STEP' }],
    channels: [{ sampler: 0, target: { node: nGold, path: 'rotation' } }, { sampler: 1, target: { node: nGlow, path: 'translation' } }, { sampler: 2, target: { node: nElbow, path: 'rotation' } }] },
    { name: 'wave', samplers: [{ input: g.accessor(new Float32Array([0, 0.5]), 'SCALAR', { minmax: true }), output: g.accessor(new Float32Array([...quatAxis([0, 0, 1], 0), ...quatAxis([0, 0, 1], 90)]), 'VEC4') }],
      channels: [{ sampler: 0, target: { node: nElbow, path: 'rotation' } }] },
  ];
  write('test-model.glb', g.glb());
}

// ---------- test-crate.gltf + .bin: external images (PNG, JPEG), a data-URI image, external buffer ----------
{
  const g = new Gltf();
  const tAlb = g.texture(null, null, { uri: 'brick-albedo.jpg' }), tNrm = g.texture(null, null, { uri: 'brick-normal.png' });
  const tGlow = g.texture(null, null, { uri: 'data:image/png;base64,' + pngs.glow.toString('base64') });
  const mat = g.material({ name: 'crate', pbrMetallicRoughness: { baseColorTexture: { index: tAlb }, metallicFactor: 0, roughnessFactor: 0.8 }, normalTexture: { index: tNrm },
    emissiveTexture: { index: tGlow }, emissiveFactor: [0.4, 0.4, 0.4] });
  g.node({ name: 'crate', mesh: g.mesh('crate', [g.prim(box(1, 1, 1), mat)]), translation: [0, 0.5, 0], rotation: quatAxis([0, 1, 0], 20) }, true);
  g.json.buffers = [{ uri: 'test-crate.bin', byteLength: g.length }];
  write('test-crate.bin', g.bin());
  write('test-crate.gltf', Buffer.from(JSON.stringify(g.json, null, 1)));
}

// ---------- chime.wav: 1.2 s bell-like tone, 16-bit mono 44.1 kHz ----------
{
  const sr = 44100, n = Math.round(sr * 1.2), pcm = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / sr, a = Math.min(1, t / 0.004) * Math.exp(-t * 3.2);
    const v = a * (0.55 * Math.sin(2 * Math.PI * 660 * t) + 0.25 * Math.sin(2 * Math.PI * 1320.7 * t) * Math.exp(-t * 4) + 0.15 * Math.sin(2 * Math.PI * 1980.3 * t) * Math.exp(-t * 7));
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32000), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  write('chime.wav', Buffer.concat([h, pcm]));
}
setTimeout(() => process.exit(0), 50);
