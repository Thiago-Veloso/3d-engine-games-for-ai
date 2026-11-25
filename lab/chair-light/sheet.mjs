import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng } from '../../cli/lib/png.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'out/lab/chair-light');
const W = 560, H = 350, PAD = 28, HEAD = 30;
const TIERS = ['medium', 'high', 'rt', 'pt'];
const ROWS = [
  ['room-sky', 0], ['room-sun', 1], ['room-lamp', 0], ['room-lamp', 2],
  ['patio-day', 10], ['patio-night', 1], ['patio-day', 6], ['patio-day', 5],
];
const load = (f) => decodePng(fs.readFileSync(path.join(OUT, f)));
const header = load('patio.png');
const out = new Uint8Array(TIERS.length * W * (HEAD + ROWS.length * H) * 4), OW = TIERS.length * W;
for (let y = 0; y < HEAD; y++) out.set(header.data.subarray(y * header.width * 4, (y * header.width + OW) * 4), y * OW * 4);
ROWS.forEach(([strip, cell], r) => TIERS.forEach((t, c) => {
  const im = load(`${strip}-${t}.png`);
  for (let y = 0; y < H; y++) {
    const sy = PAD + cell * H + y, dy = HEAD + r * H + y;
    out.set(im.data.subarray(sy * im.width * 4, (sy * im.width + W) * 4), (dy * OW + c * W) * 4);
  }
}));
const file = path.join(OUT, 'chair-light-sheet.png');
fs.writeFileSync(file, encodePng({ width: OW, height: HEAD + ROWS.length * H, data: out }));
console.log(path.relative(ROOT, file));
