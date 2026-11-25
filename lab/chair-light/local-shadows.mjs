import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../cli/lib/chrome.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const DIR = path.join(ROOT, arg('dir', 'out/lab/chair-light/local-shadows'));
const W = 560, H = 350, PAD = 28;
const COLS = [['before/', 'medium', 'before: raster medium (3x3)'], ['before/', 'high', 'before: raster high (3x3)'], ['', 'medium', 'after: raster medium'], ['', 'high', 'after: raster high'], ['', 'pt', 'path traced reference']];
const ROWS = arg('rows', 'patio-night:0,patio-night:1,patio-night:2,room-lamp:0,room-lamp:2').split(',').map((r) => r.split(':'));
const cells = ROWS.map(([strip, cell]) => COLS.map(([dir, tier]) => {
  const f = path.join(DIR, `${dir}${strip}-${tier}.png`);
  return fs.existsSync(f) ? { src: 'data:image/png;base64,' + fs.readFileSync(f).toString('base64'), y: PAD + Number(cell) * H } : null;
}));
const page = await launch({ width: 1280, height: 860 });
try {
  const img = await page.evaluate(`(async () => {
    const cells = ${JSON.stringify(cells)}, cols = ${JSON.stringify(COLS.map((c) => c[2]))}, W = ${W}, H = ${H}, top = 30;
    const load = (src) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = src; });
    const c = document.createElement('canvas'); c.width = cols.length * W; c.height = top + cells.length * H;
    const g = c.getContext('2d'); g.fillStyle = '#111'; g.fillRect(0, 0, c.width, c.height);
    g.font = 'bold 15px system-ui'; g.fillStyle = '#eee'; cols.forEach((t, k) => g.fillText(t, k * W + 10, 20));
    for (let r = 0; r < cells.length; r++) for (let k = 0; k < cells[r].length; k++) {
      const cell = cells[r][k]; if (!cell) continue;
      g.drawImage(await load(cell.src), 0, cell.y, W, H, k * W, top + r * H, W, H);
    }
    return c.toDataURL('image/png');
  })()`, { timeout: 120000 });
  const out = path.join(DIR, arg('out', 'local-shadows-sheet.png'));
  fs.writeFileSync(out, Buffer.from(img.split(',')[1], 'base64'));
  console.log(path.relative(ROOT, out));
} finally { await page.close(); }
process.exit(0);
