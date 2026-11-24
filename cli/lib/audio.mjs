import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { analyze } from '../../engine/audio/analyze.js';
import { encodeWav, decodeWav } from '../../engine/audio/wav.js';
import { audioSheet } from './audio-sheet.mjs';

function brief(a) {
  const { envelopeDb, bandsDb, ...rest } = a;
  return rest;
}

async function renderModule(ROOT, args) {
  const synth = await import(pathToFileURL(path.join(ROOT, 'engine/audio/synth.js')).href);
  const file = path.resolve(args.module);
  const mixer = await import(pathToFileURL(path.join(ROOT, 'engine/audio/mixer.js')).href);
  const mod = await import(pathToFileURL(file).href);
  const name = typeof args.export === 'string' ? args.export : 'default';
  const rec = mod[name];
  if (!rec) throw new Error(`no export "${name}" in ${args.module} (exports: ${Object.keys(mod).join(', ')})`);
  const params = args.params ? JSON.parse(args.params) : {};
  if (args.seed !== undefined) params.seed = Number(args.seed);
  const label = `${path.basename(file, '.js')}${name === 'default' ? '' : '-' + name}`;
  if (typeof rec === 'function' && !rec.render) {
    const t0 = performance.now(), r = await rec(synth.dsp, { ...synth, ...mixer, params });
    return { label, sampleRate: r.sampleRate || synth.SR, channels: r.channels, marks: r.marks || [], loop: !!r.loop, ms: Math.round(performance.now() - t0) };
  }
  const variants = Number(args.variants || 1), repeat = Number(args.repeat || 1), gap = Number(args.gap ?? 0.6);
  const takes = [];
  const t0 = performance.now();
  for (let v = 0; v < variants; v++) takes.push(synth.renderRecipe(rec, { ...params, variant: (params.variant || 0) + v }));
  const sr = takes[0].sampleRate, nc = Math.max(...takes.map((t) => t.channels.length));
  const gapN = variants > 1 ? Math.round(gap * sr) : 0;
  const total = takes.reduce((s, t) => s + t.channels[0].length * repeat + gapN, 0) - gapN;
  const channels = Array.from({ length: nc }, () => new Float32Array(total)), marks = [];
  let at = 0;
  takes.forEach((t, v) => {
    if (variants > 1) marks.push({ t: at / sr, label: 'v' + ((params.variant || 0) + v) });
    for (let r = 0; r < repeat; r++) {
      if (r > 0) marks.push({ t: at / sr, label: 'seam' });
      for (let c = 0; c < nc; c++) channels[c].set(t.channels[Math.min(c, t.channels.length - 1)], at);
      at += t.channels[0].length;
    }
    at += gapN;
  });
  return { label, sampleRate: sr, channels, marks, loop: takes[0].loop, takes, ms: Math.round(performance.now() - t0) };
}

export async function audioCommand(ROOT, args) {
  let r;
  if (args.file) {
    const w = decodeWav(fs.readFileSync(path.resolve(args.file)));
    r = { label: path.basename(args.file, '.wav'), sampleRate: w.sampleRate, channels: w.channels, marks: [] };
  } else if (args.module) r = await renderModule(ROOT, args);
  else throw new Error('audio needs --module <file.js> or --file <x.wav>');
  const out = path.resolve(typeof args.out === 'string' ? args.out : path.join(ROOT, 'out', 'audio', r.label + '.wav'));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const base = out.replace(/\.wav$/i, '');
  const a = analyze(r.channels, r.sampleRate, { loop: r.loop && !(args.repeat > 1) });
  const result = { wav: out, sheet: base + '.png', renderMs: r.ms, ...a };
  if (r.takes && r.takes.length > 1) {
    result.takes = r.takes.map((t, i) => { const x = analyze(t.channels, t.sampleRate); return { variant: i, seconds: x.seconds, peakDb: x.peakDb, lufsTransient: x.lufs.transientMax, lufsMax: x.lufs.momentaryMax, centroidHz: x.centroidHz, decay40: x.decay.to40dbS, peaks: x.peaks.slice(0, 3).map((p) => p.hz) }; });
  }
  if (!args.file) fs.writeFileSync(out, encodeWav(r.channels, r.sampleRate, { bits: Number(args.bits || 24) }));
  const title = `${r.label}  ${a.seconds}s  peak ${a.truePeakDb} dBTP  ${a.lufs.integrated} LUFS  max ${a.lufs.momentaryMax}`;
  fs.writeFileSync(base + '.png', audioSheet(r.channels, r.sampleRate, { title, marks: r.marks }));
  if (args.compare) {
    const w = decodeWav(fs.readFileSync(path.resolve(args.compare)));
    const b = analyze(w.channels, w.sampleRate);
    fs.writeFileSync(base + '-compare.png', audioSheet(w.channels, w.sampleRate, { title: `${path.basename(args.compare)}  ${b.seconds}s  ${b.lufs.integrated} LUFS  max ${b.lufs.momentaryMax}` }));
    result.compare = { file: args.compare, sheet: base + '-compare.png', ...brief(b) };
  }
  fs.writeFileSync(base + '.json', JSON.stringify(result, null, 1));
  console.log(compact(args.full ? result : brief(result)));
}

export function compact(o, ind = '') {
  const one = JSON.stringify(o);
  if (one.length <= 110 || o === null || typeof o !== 'object') return one;
  const next = ind + ' ';
  if (Array.isArray(o)) return '[\n' + o.map((x) => next + compact(x, next)).join(',\n') + '\n' + ind + ']';
  return '{\n' + Object.entries(o).map(([k, v]) => next + JSON.stringify(k) + ': ' + compact(v, next)).join(',\n') + '\n' + ind + '}';
}
