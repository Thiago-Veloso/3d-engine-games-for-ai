import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng } from '../../cli/lib/png.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'out/lab/chair-light');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const W = Number(arg('w', 560)), H = Number(arg('h', 350)), PAD = 28;
const COLS = arg('cols', 'before/high,medium,high,rt,pt').split(',');
const ROWS = arg('rows', 'room-sky:0,room-sun:0,room-sun:1,room-lamp:0,room-lamp:2').split(',').map((r) => r.split(':'));
const BANNER = 30, LABEL = { 'before/high': 'before: raster high, no GI', medium: 'raster medium + GI', high: 'raster high + GI', rt: 'ray traced + GI', pt: 'path traced reference' };
const out = new Uint8Array(COLS.length * W * (BANNER + ROWS.length * H) * 4).fill(17), OW = COLS.length * W;
for (let i = 3; i < out.length; i += 4) out[i] = 255;
ROWS.forEach(([strip, cell], r) => COLS.forEach((col, c) => {
  const dir = col.includes('/') ? col.split('/')[0] + '/' : '', tier = col.split('/').pop();
  const file = path.join(OUT, `${dir}${strip}-${tier}.png`);
  if (!fs.existsSync(file)) return;
  const im = decodePng(fs.readFileSync(file));
  for (let y = 0; y < H; y++) {
    const sy = PAD + Number(cell) * H + y, dy = BANNER + r * H + y;
    if (sy >= im.height) break;
    out.set(im.data.subarray(sy * im.width * 4, (sy * im.width + Math.min(W, im.width)) * 4), (dy * OW + c * W) * 4);
  }
}));
const file = path.join(OUT, arg('out', 'gi-sheet.png'));
fs.writeFileSync(file, encodePng({ width: OW, height: BANNER + ROWS.length * H, data: out }));
fs.writeFileSync(file.replace(/\.png$/, '.json'), JSON.stringify({ columns: COLS.map((c) => LABEL[c] || c), rows: ROWS.map((r) => r.join(':')) }));
console.log(path.relative(ROOT, file));
