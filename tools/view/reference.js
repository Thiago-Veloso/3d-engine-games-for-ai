const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };

function hexColor(h) {
  const s = String(h).replace('#', ''), n = parseInt(s.length === 3 ? s.split('').map((x) => x + x).join('') : s, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function cropImage(img, crop) {
  if (!crop) return img;
  const [x0, y0, w, h] = crop.map(Math.round), out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = x + x0, sy = y + y0, o = (y * w + x) * 4;
    if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) continue;
    const i = (sy * img.width + sx) * 4;
    out[o] = img.data[i]; out[o + 1] = img.data[i + 1]; out[o + 2] = img.data[i + 2]; out[o + 3] = img.data[i + 3];
  }
  return { width: w, height: h, data: out };
}

export function silhouette(img0, { crop = null, background = 'auto', tolerance = 30, alpha = 128, keep = 0.02 } = {}) {
  const img = cropImage(img0, crop), { width: W, height: H, data: D } = img, N = W * H, bg = new Uint8Array(N);
  let transparent = 0;
  for (let x = 0; x < W; x++) for (const y of [0, H - 1]) if (D[(y * W + x) * 4 + 3] < 250) transparent++;
  for (let y = 0; y < H; y++) for (const x of [0, W - 1]) if (D[(y * W + x) * 4 + 3] < 250) transparent++;
  const useAlpha = background === 'alpha' || (background === 'auto' && transparent > (W + H) * 0.5);
  if (useAlpha) for (let i = 0; i < N; i++) bg[i] = D[i * 4 + 3] < alpha ? 1 : 0;
  else {
    const fixed = background !== 'auto' ? hexColor(background) : null, rowL = [], rowR = [], k = Math.max(2, Math.round(W * 0.012));
    for (let y = 0; y < H; y++) {
      const side = (x0, x1) => [0, 1, 2].map((c) => { const v = []; for (let x = x0; x < x1; x++) v.push(D[(y * W + x) * 4 + c]); return median(v); });
      rowL.push(fixed || side(0, k)); rowR.push(fixed || side(W - k, W));
    }
    const isBg = (i) => {
      const x = i % W, y = (i / W) | 0, t = W > 1 ? x / (W - 1) : 0, L = rowL[y], R = rowR[y];
      const dr = D[i * 4] - (L[0] + (R[0] - L[0]) * t), dg = D[i * 4 + 1] - (L[1] + (R[1] - L[1]) * t), db = D[i * 4 + 2] - (L[2] + (R[2] - L[2]) * t);
      return D[i * 4 + 3] < alpha || dr * dr + dg * dg + db * db < tolerance * tolerance;
    };
    const stack = [];
    const seed = (i) => { if (!bg[i] && isBg(i)) { bg[i] = 1; stack.push(i); } };
    for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); }
    for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
    while (stack.length) {
      const i = stack.pop(), x = i % W;
      if (x > 0) seed(i - 1); if (x < W - 1) seed(i + 1); if (i >= W) seed(i - W); if (i < N - W) seed(i + W);
    }
  }
  const mask = new Uint8Array(N), comp = new Int32Array(N).fill(-1), sizes = [];
  for (let s = 0; s < N; s++) {
    if (bg[s] || comp[s] >= 0) continue;
    const id = sizes.length, st = [s]; comp[s] = id; let n = 0;
    while (st.length) {
      const i = st.pop(), x = i % W; n++;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < N && !bg[j] && comp[j] < 0) { comp[j] = id; st.push(j); }
    }
    sizes.push(n);
  }
  const big = Math.max(0, ...sizes);
  let x0 = W, y0 = H, x1 = -1, y1 = -1, area = 0;
  for (let i = 0; i < N; i++) if (comp[i] >= 0 && sizes[comp[i]] >= big * keep) {
    mask[i] = 1; area++;
    const x = i % W, y = (i / W) | 0;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (!area) throw new Error('reference silhouette: nothing found apart from the background (try background "#rrggbb", a lower tolerance or a crop)');
  return { width: W, height: H, mask, area, bbox: { x0, y0, x1, y1 }, crop: crop || null, method: useAlpha ? 'alpha' : background === 'auto' ? 'border color' : 'color ' + background };
}

export function runs(sil, y, gap = 2) {
  const { width: W, mask } = sil, out = [];
  let start = -1;
  for (let x = 0; x <= W; x++) {
    const on = x < W && mask[y * W + x];
    if (on && start < 0) start = x;
    if (!on && start >= 0) { const last = out[out.length - 1]; if (last && start - last[1] - 1 <= gap) last[1] = x - 1; else out.push([start, x - 1]); start = -1; }
  }
  return out;
}

export function scaleOf(sil, { height = null, metersPerPixel = null, centerX = null } = {}) {
  const b = sil.bbox, hp = b.y1 - b.y0 + 1;
  const mpp = metersPerPixel || (height ? height / hp : 1 / hp);
  return { mpp, cx: centerX ?? (b.x0 + b.x1 + 1) / 2, ground: b.y1 + 1 };
}

export function profile(sil, { height = null, metersPerPixel = null, centerX = null, rows = 24, gap = 2 } = {}) {
  const b = sil.bbox, { mpp, cx, ground } = scaleOf(sil, { height, metersPerPixel, centerX }), r3 = (v) => +v.toFixed(3);
  const list = [];
  for (let k = 0; k < rows; k++) {
    const yp = Math.min(b.y1, Math.max(b.y0, Math.round(b.y1 - ((k + 0.5) / rows) * (b.y1 - b.y0 + 1)))), seg = runs(sil, yp, gap);
    if (!seg.length) { list.push({ y: r3((ground - yp - 0.5) * mpp), width: 0, segments: [] }); continue; }
    const l = (seg[0][0] - cx) * mpp, r = (seg[seg.length - 1][1] + 1 - cx) * mpp;
    list.push({ y: r3((ground - yp - 0.5) * mpp), left: r3(l), right: r3(r), width: r3(r - l), segments: seg.map(([a, c]) => [r3((a - cx) * mpp), r3((c + 1 - cx) * mpp)]) });
  }
  const widest = list.reduce((m, x) => (x.width > m.width ? x : m), { width: 0 });
  return {
    method: sil.method, pixels: { width: b.x1 - b.x0 + 1, height: b.y1 - b.y0 + 1, bbox: b, centerX: cx },
    metersPerPixel: +mpp.toPrecision(5), height: r3((b.y1 - b.y0 + 1) * mpp), width: r3((b.x1 - b.x0 + 1) * mpp),
    left: r3((b.x0 - cx) * mpp), right: r3((b.x1 + 1 - cx) * mpp), widest: { y: widest.y, width: widest.width }, rows: list,
  };
}

export const measure = (img, opts = {}) => profile(silhouette(img, opts), opts);

export function compareMasks(model, ref, W, H, rows = 24) {
  let both = 0, onlyM = 0, onlyR = 0, y0 = H, y1 = -1;
  for (let i = 0; i < W * H; i++) {
    const m = model[i], r = ref[i];
    if (m && r) both++; else if (m) onlyM++; else if (r) onlyR++;
    if (m || r) { const y = (i / W) | 0; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  const band = [];
  if (y1 >= y0) for (let k = 0; k < rows; k++) {
    const ya = Math.round(y0 + (k / rows) * (y1 - y0 + 1)), yb = Math.round(y0 + ((k + 1) / rows) * (y1 - y0 + 1));
    let wm = 0, wr = 0;
    for (let y = ya; y < yb; y++) for (let x = 0; x < W; x++) { wm += model[y * W + x]; wr += ref[y * W + x]; }
    band.push({ from: ya, to: yb, model: wm / Math.max(1, yb - ya), ref: wr / Math.max(1, yb - ya) });
  }
  const union = both + onlyM + onlyR;
  return { iou: union ? both / union : 0, modelOnly: union ? onlyM / union : 0, refOnly: union ? onlyR / union : 0, bands: band };
}

export async function loadImage(src) {
  if (typeof src === 'object' && src.data) return src;
  if (typeof document !== 'undefined' || typeof OffscreenCanvas !== 'undefined') {
    const r = await fetch(src); if (!r.ok) throw new Error(`reference image ${src}: ${r.status}`);
    const bmp = await createImageBitmap(await r.blob()), c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d');
    g.drawImage(bmp, 0, 0);
    return g.getImageData(0, 0, bmp.width, bmp.height);
  }
  const fsName = 'node:fs', pngUrl = new URL('../../cli/lib/png.mjs', import.meta.url).href;
  const [{ readFileSync }, png] = await Promise.all([import(fsName), import(pngUrl)]);
  const buf = readFileSync(src);
  if (buf[0] !== 0x89) throw new Error(`reference image ${src}: only PNG is read in Node (motor measure reads any format through the browser)`);
  return png.decodePng(buf);
}
