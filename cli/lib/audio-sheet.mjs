import { spectrogram, mix } from '../../engine/audio/analyze.js';
import { encodePng } from './png.mjs';

const GLYPHS = {
  '0': '7555577', '1': '2622227', '2': '7117447', '3': '7113117', '4': '5557111', '5': '7447117', '6': '7447557', '7': '7111222', '8': '7557557', '9': '7557117',
  '.': '0000002', '-': '0007000', ' ': '0000000', k: '4455654', H: '5557555', z: '0071247', s: '0034217', d: '1137557', B: '6557557', L: '4444447', U: '5555557', F: '7447444',
  T: '7222222', P: '6556444', a: '0031757', m: '0007775', p: '0655644', ':': '0020020', '/': '1112444', v: '0055552', r: '0064444', e: '0025746', n: '0065555',
  t: '2272223', i: '2022222', o: '0025552', c: '0034443', l: '2222223', w: '0055577', g: '0035316', h: '4465555', u: '0055553', b: '4465556', f: '1242222', y: '0055317', x: '0055255', q: '0035311', A: '2555755', S: '3442116', M: '5775555', N: '5775555', R: '6556655', E: '7447447', C: '3444443', D: '6555556', G: '3445553', I: '7222227', O: '2555552', V: '5555552', W: '5555775', X: '5522255', Y: '5552222', K: '5566655', Q: '2555563', Z: '7112447', J: '1111552', '(': '1244421', ')': '4211124', '_': '0000007', '%': '5112445', '+': '0027200', '=': '0070700', ',': '0000024', '#': '5757575',
};

function canvas(width, height, bg) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(bg, i * 4), (data[i * 4 + 3] = 255);
  const put = (x, y, c) => { if (x < 0 || y < 0 || x >= width || y >= height) return; const o = (y * width + x) * 4; data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; };
  const text = (x, y, s, c, scale = 2) => {
    for (const ch of String(s)) {
      const g = GLYPHS[ch] ?? GLYPHS[ch.toLowerCase()] ?? GLYPHS[' '];
      for (let r = 0; r < 7; r++) { const bits = Number(g[r]); for (let b = 0; b < 3; b++) if (bits & (4 >> b)) for (let u = 0; u < scale; u++) for (let v = 0; v < scale; v++) put(x + b * scale + u, y + r * scale + v, c); }
      x += 4 * scale;
    }
  };
  return { width, height, data, put, text };
}

function heat(t) {
  t = Math.max(0, Math.min(1, t));
  const stops = [[0, [8, 8, 16]], [0.25, [40, 20, 90]], [0.5, [150, 30, 110]], [0.72, [235, 100, 40]], [0.9, [252, 200, 70]], [1, [255, 255, 220]]];
  for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) { const [a, ca] = stops[i - 1], [b, cb] = stops[i], u = (t - a) / (b - a); return ca.map((x, k) => Math.round(x + (cb[k] - x) * u)); }
  return stops[stops.length - 1][1];
}

export function audioSheet(channels, sr, { title = '', marks = [], range = 90 } = {}) {
  const W = 1200, left = 70, right = 20, plotW = W - left - right, waveH = 140, specH = 300, top = 40, gap = 30;
  const H = top + waveH + gap + specH + 50;
  const cv = canvas(W, H, [18, 18, 22]);
  const fg = [220, 220, 225], dim = [110, 110, 120], grid = [60, 60, 70];
  cv.text(left, 12, title, fg);
  const n = channels[0].length, seconds = n / sr;
  const tick = seconds > 20 ? 5 : seconds > 8 ? 2 : seconds > 3 ? 1 : seconds > 1 ? 0.25 : 0.1;
  channels.forEach((c, ci) => {
    const h = waveH / channels.length, y0 = top + ci * h, mid = y0 + h / 2;
    for (let x = 0; x < plotW; x++) cv.put(left + x, Math.round(mid), grid);
    for (let x = 0; x < plotW; x++) {
      const a = Math.floor((x / plotW) * n), b = Math.max(a + 1, Math.floor(((x + 1) / plotW) * n));
      let lo = 0, hi = 0, sq = 0;
      for (let i = a; i < b; i++) { const v = c[i]; if (v < lo) lo = v; if (v > hi) hi = v; sq += v * v; }
      const rms = Math.sqrt(sq / (b - a)), ya = Math.round(mid - hi * h * 0.48), yb = Math.round(mid - lo * h * 0.48);
      for (let y = ya; y <= yb; y++) cv.put(left + x, y, Math.abs(y - mid) <= rms * h * 0.48 ? [120, 200, 255] : [60, 120, 170]);
      if (hi >= 0.999 || lo <= -0.999) for (let y = y0; y < y0 + 4; y++) cv.put(left + x, y, [255, 40, 40]);
    }
  });
  cv.text(4, top + waveH / 2 - 7, 'wave', dim);
  const s = spectrogram(channels, sr, { columns: plotW, rows: specH }), sy = top + waveH + gap;
  let mx = -200; for (const v of s.data) if (v > mx) mx = v;
  for (let x = 0; x < plotW; x++) {
    const cx = Math.min(s.columns - 1, Math.floor((x / plotW) * s.columns));
    for (let y = 0; y < specH; y++) cv.put(left + x, sy + specH - 1 - y, heat((s.data[cx * s.rows + y] - (mx - range)) / range));
  }
  const ly = (f) => sy + specH - 1 - Math.round(((Math.log(f) - Math.log(s.fmin)) / (Math.log(s.fmax) - Math.log(s.fmin))) * specH);
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]) {
    if (f > s.fmax) continue;
    const y = ly(f);
    for (let x = 0; x < plotW; x += 6) cv.put(left + x, y, [90, 90, 100]);
    cv.text(4, y - 6, f >= 1000 ? `${f / 1000}k` : String(f), dim);
  }
  cv.text(4, sy + specH + 8, 'Hz', dim);
  for (let t = 0; t <= seconds + 1e-9; t += tick) {
    const x = left + Math.round((t / seconds) * (plotW - 1));
    for (let y = top; y < sy + specH; y += 4) cv.put(x, y, [70, 70, 80]);
    cv.text(x - 6, sy + specH + 8, +t.toFixed(2) + 's', dim);
  }
  for (const m of marks) {
    const x = left + Math.round((m.t / seconds) * (plotW - 1));
    for (let y = top; y < sy + specH; y++) if (y % 3) cv.put(x, y, [120, 255, 140]);
    if (m.label) cv.text(x + 3, sy + specH + 26, m.label, [120, 255, 140]);
  }
  cv.text(W - 330, 12, `spectrogram ${range} dB range`, dim);
  return encodePng({ width: W, height: H, data: cv.data });
}

export { mix };
