// Texture inspection for the debug API (window.engine): read a recipe's set back from the GPU, measure each channel,
// check that it tiles and whether it repeats visibly, compare two sets (a GPU port against its JS original), and draw a
// sheet of every channel, the mips and a tiled view as one PNG (motor texture).

/** Reads one layer and mip of a texture back as RGBA8 bytes (rows packed). */
export async function readTexture(device, texture, size, { layer = 0, mip = 0 } = {}) {
  const s = Math.max(1, size >> mip), bpr = Math.ceil((s * 4) / 256) * 256;
  const buf = device.createBuffer({ size: bpr * s, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = device.createCommandEncoder({ label: 'texture readback' });
  enc.copyTextureToBuffer({ texture, mipLevel: mip, origin: [0, 0, layer] }, { buffer: buf, bytesPerRow: bpr }, [s, s, 1]);
  device.queue.submit([enc.finish()]);
  await buf.mapAsync(GPUMapMode.READ);
  const src = new Uint8Array(buf.getMappedRange()), out = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++) out.set(src.subarray(y * bpr, y * bpr + s * 4), y * s * 4);
  buf.unmap(); buf.destroy();
  return { size: s, data: out };
}

const CHANNELS = { albedo: ['r', 'g', 'b', 'alpha'], normal: ['x', 'y', 'z'], orm: ['ao', 'rough', 'metal', 'height'] };
const srgbToLin = (x) => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));

/**
 * Numbers that let an agent judge a texture without guessing: per channel min / mean / max (0..1; albedo also its mean
 * linear luminance), the seam (how much the left and right, top and bottom edges differ compared with neighbouring
 * pixels inside: about 1 when the texture tiles, much more when it does not), and repetition (how strongly the
 * texture's largest features repeat inside one tile: high values read as a visible pattern when tiled).
 */
export function textureStats(outputs) {
  const stats = {};
  for (const [key, { size: S, data }] of Object.entries(outputs)) {
    const ch = CHANNELS[key], n = S * S, st = {};
    ch.forEach((name, c) => {
      let mn = 255, mx = 0, sum = 0;
      for (let i = 0; i < n; i++) { const v = data[i * 4 + c]; if (v < mn) mn = v; if (v > mx) mx = v; sum += v; }
      st[name] = { min: +(mn / 255).toFixed(3), mean: +(sum / n / 255).toFixed(3), max: +(mx / 255).toFixed(3) };
    });
    if (key === 'albedo') {
      let lum = 0;
      for (let i = 0; i < n; i++) lum += 0.2126 * srgbToLin(data[i * 4] / 255) + 0.7152 * srgbToLin(data[i * 4 + 1] / 255) + 0.0722 * srgbToLin(data[i * 4 + 2] / 255);
      st.luminance = +(lum / n).toFixed(3);
    }
    st.seam = seam(data, S, ch.length);
    stats[key] = st;
  }
  stats.repetition = repetition(outputs.albedo);
  return stats;
}
// the difference between the last and first column (and row) compared with the largest difference between any two
// neighbouring columns (rows) inside: 1 or less when the wrap is no harder an edge than the texture's own features
function seam(d, S, chans) {
  const px = (x, y, c) => d[(y * S + x) * 4 + c];
  const line = (a, b, cols) => { let s = 0; for (let i = 0; i < S; i++) for (let c = 0; c < chans; c++) s += Math.abs(cols ? px(a, i, c) - px(b, i, c) : px(i, a, c) - px(i, b, c)); return s; };
  let worst = 0;
  for (const cols of [true, false]) {
    let inner = 1e-9;
    for (let k = 0; k < S - 1; k++) inner = Math.max(inner, line(k, k + 1, cols));
    worst = Math.max(worst, line(S - 1, 0, cols) / Math.max(inner, S * chans * 0.5));
  }
  return +worst.toFixed(2);
}
// autocorrelation of the luminance (64x64 downsample) at every offset except near zero: the highest normalized peak.
// 0 = no feature repeats, 1 = a pattern that repeats exactly inside the tile (a grid of copies).
function repetition(albedo) {
  if (!albedo) return null;
  const { size: S, data } = albedo, N = 64, f = S / N, g = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let s = 0;
    for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) { const k = ((y * f + j) * S + x * f + i) * 4; s += data[k] * 0.2126 + data[k + 1] * 0.7152 + data[k + 2] * 0.0722; }
    g[y * N + x] = s / (f * f);
  }
  let mean = 0; for (const v of g) mean += v; mean /= g.length;
  let varSum = 0; for (let i = 0; i < g.length; i++) { g[i] -= mean; varSum += g[i] * g[i]; }
  if (varSum < 1e-6) return 0;
  let best = 0;
  for (let oy = 0; oy < N; oy++) for (let ox = 0; ox < N; ox++) {
    const dx = Math.min(ox, N - ox), dy = Math.min(oy, N - oy);
    if (dx * dx + dy * dy < 36) continue; // near offsets only measure smoothness
    let s = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) s += g[y * N + x] * g[((y + oy) % N) * N + ((x + ox) % N)];
    if (s / varSum > best) best = s / varSum;
  }
  return +best.toFixed(3);
}

/** Per output: mean and largest byte difference, and the share of pixels where any channel differs by more than 1 step. */
export function diffOutputs(a, b) {
  const out = {};
  for (const key of Object.keys(a)) {
    const da = a[key].data, db = b[key].data, n = da.length / 4;
    let sum = 0, max = 0, px = 0;
    for (let i = 0; i < n; i++) {
      let any = false;
      for (let c = 0; c < 4; c++) { const d = Math.abs(da[i * 4 + c] - db[i * 4 + c]); sum += d; if (d > max) max = d; if (d > 1) any = true; }
      if (any) px++;
    }
    out[key] = { mean: +(sum / (n * 4)).toFixed(3), max, pixels: +((px / n) * 100).toFixed(3) + '%' };
  }
  return out;
}

/**
 * Sheet of a set: albedo (with alpha over a checker), normal, ao, roughness, metallic, height, the mip chain of the
 * albedo, and the albedo tiled 3x3 (repetition and seams show at a glance). Returns a PNG data URL.
 */
export async function textureSheet(outputs, title, { cell = 256, note = '' } = {}) {
  const S = outputs.albedo.size;
  const tiles = [['albedo', 'albedo'], ['normal', 'normal'], ['ao', 'orm', 0], ['roughness', 'orm', 1], ['metallic', 'orm', 2], ['height', 'orm', 3]];
  const W = cell * 4 + 50, H = 30 + 2 * (cell + 24) + cell * 0.5 + 34;
  const c = new OffscreenCanvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#1b1d21'; g.fillRect(0, 0, W, H);
  g.font = '13px sans-serif';
  const image = (key, chan) => {
    const { size, data } = outputs[key], im = new ImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      if (chan === undefined) {
        const a = key === 'albedo' ? data[i * 4 + 3] / 255 : 1, chk = (((i % size) >> 4) + ((i / size | 0) >> 4)) % 2 ? 90 : 140;
        for (let k = 0; k < 3; k++) im.data[i * 4 + k] = data[i * 4 + k] * a + chk * (1 - a);
      } else for (let k = 0; k < 3; k++) im.data[i * 4 + k] = data[i * 4 + chan];
      im.data[i * 4 + 3] = 255;
    }
    return createImageBitmap(im);
  };
  const label = (t, x, y) => { g.fillStyle = '#e8e8e8'; g.fillText(t, x, y); };
  label(title, 10, 18);
  for (let i = 0; i < tiles.length; i++) {
    const [name, key, chan] = tiles[i], x = 10 + (i % 4) * (cell + 10), y = 30 + Math.floor(i / 4) * (cell + 24);
    g.drawImage(await image(key, chan), x, y + 4, cell, cell);
    label(name, x, y + cell + 18);
  }
  // the albedo tiled 3x3 in the next cell: seams and repetition show at a glance
  const tx = 10 + 2 * (cell + 10), ty = 30 + (cell + 24), alb = await image('albedo');
  const tiled = new OffscreenCanvas(S * 3, S * 3), tg = tiled.getContext('2d'); // copies at 1:1, then scaled once: no filtering seams
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) tg.drawImage(alb, i * S, j * S);
  g.drawImage(tiled, tx, ty + 4, cell, cell);
  if (note) { g.fillStyle = '#c8c8c8'; note.split('\n').forEach((line, i) => g.fillText(line, tx + cell + 20, ty + 22 + i * 18)); }
  label('tiled 3x3', tx, ty + cell + 18);
  if (outputs.mips) {
    let x = 10, y = 30 + 2 * (cell + 24) + 4;
    for (const m of outputs.mips) {
      const w = Math.max(4, Math.round(cell * 0.5 * m.size / S));
      const im = new ImageData(m.size, m.size); for (let i = 0; i < m.size * m.size; i++) { im.data.set(m.data.subarray(i * 4, i * 4 + 3), i * 4); im.data[i * 4 + 3] = 255; }
      g.imageSmoothingEnabled = false; g.drawImage(await createImageBitmap(im), x, y, w, w); g.imageSmoothingEnabled = true;
      x += w + 6;
    }
    label('albedo mips ' + S + ' to 1', 10, y + cell * 0.5 + 18);
  }
  const blob = await c.convertToBlob({ type: 'image/png' });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return 'data:image/png;base64,' + btoa(bin);
}
