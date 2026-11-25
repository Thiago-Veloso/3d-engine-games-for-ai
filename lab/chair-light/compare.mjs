import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const [dir, strip, ...tiers] = process.argv.slice(2);
const base = path.join(ROOT, 'out/lab/chair-light', dir);
const load = (t) => JSON.parse(fs.readFileSync(path.join(base, `${strip}-${t}.light.json`), 'utf8'));
const ref = load('pt'), names = ['top left', 'top', 'top right', 'left', 'centre', 'right', 'bottom left', 'bottom', 'bottom right'];
const out = ref.map((c, i) => ({ cell: c.label, pt: { median: c.ev.p50, regions: c.regions }, tiers: Object.fromEntries((tiers.length ? tiers : ['medium', 'high', 'rt']).map((t) => {
  const x = load(t)[i];
  const diff = x.regions.map((v, k) => (v === null || c.regions[k] === null ? null : Math.round((2 ** (v - c.regions[k]) - 1) * 100)));
  return [t, { median: x.ev.p50, vsPt: Math.round((2 ** (x.ev.p50 - c.ev.p50) - 1) * 100) + '%', regions: Object.fromEntries(names.map((n, k) => [n, diff[k] + '%'])) }];
})) }));
console.log(JSON.stringify(out, null, 1));
