import fs from 'node:fs';
import { decodePng } from '../../cli/lib/png.mjs';

const [file, cellH = '350', ...boxes] = process.argv.slice(2);
const img = decodePng(fs.readFileSync(file)), H = Number(cellH), pad = 28;
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const out = {};
for (const b of boxes) {
  const [name, cell, x0, y0, x1, y1] = b.split(':');
  let r = 0, g = 0, bl = 0, n = 0;
  for (let y = pad + Number(cell) * H + Number(y0); y < pad + Number(cell) * H + Number(y1); y++) for (let x = Number(x0); x < Number(x1); x++) {
    const i = (y * img.width + x) * 4; r += lin(img.data[i]); g += lin(img.data[i + 1]); bl += lin(img.data[i + 2]); n++;
  }
  r /= n; g /= n; bl /= n;
  out[name] = { lum: +(0.2126 * r + 0.7152 * g + 0.0722 * bl).toFixed(4), rgb: [r, g, bl].map((v) => +v.toFixed(3)) };
}
console.log(JSON.stringify(out));
