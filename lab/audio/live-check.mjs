import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../cli/lib/server.mjs';
import { launch } from '../../cli/lib/chrome.mjs';
import { analyze, loudness, spectrum } from '../../engine/audio/analyze.js';
import { encodeWav } from '../../engine/audio/wav.js';
import { audioSheet } from '../../cli/lib/audio-sheet.mjs';
import { dsp } from '../../engine/audio/synth.js';
import { renderMix } from '../../engine/audio/mixer.js';
import { liveSceneOffline } from './live-scene.js';
import { resample } from '../../engine/audio/live.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const out = process.argv[2] || path.join(ROOT, 'out', 'audio');
const browserName = process.argv[3] || 'chrome';
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f32 = (b) => { const u = Buffer.from(b, 'base64'); return new Float32Array(u.buffer, u.byteOffset, u.byteLength / 4).slice(); };

const { server, url } = await startServer(ROOT);
let page;
try {
  if (browserName === 'safari') page = await (await import('../../cli/lib/safari.mjs')).launchSafari({ width: 800, height: 600 });
  else page = await launch({ width: 800, height: 600 });
  await page.navigate(url + '/lab/audio/live.html');
  for (let i = 0; i < 50 && !(await page.evaluate('!!window.liveCheck')); i++) await sleep(100);
  if (page.send) {
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: 100, y: 100, button: 'left', clickCount: 1 });
  } else await page.evaluate('window.audioSystem.unlock()');
  let st;
  for (let i = 0; i < 60; i++) { st = await page.evaluate('window.liveCheck.state()'); if (st.unlocked) break; await sleep(100); }
  if (!st.unlocked) throw new Error('audio never unlocked: ' + JSON.stringify(st) + '\n' + (page.logs || []).join('\n'));
  await page.evaluate('window.liveCheck.prepare()', { timeout: 300000 });
  const live = await page.evaluate('window.liveCheck.run()', { timeout: 120000 });
  const zones = await page.evaluate('window.liveCheck.zones()');
  const sr = live.sampleRate;
  let L = f32(live.l), R = f32(live.r);
  const off = await liveSceneOffline(dsp, { renderMix });
  let oc = off.channels;
  if (sr !== off.sampleRate) oc = oc.map((c) => resample(c, off.sampleRate, sr));
  fs.writeFileSync(path.join(out, `live-${browserName}.wav`), encodeWav([L, R], sr));
  fs.writeFileSync(path.join(out, `live-${browserName}.png`), audioSheet([L, R], sr, { title: `live ${browserName}`, marks: off.marks }));
  fs.writeFileSync(path.join(out, 'live-offline.wav'), encodeWav(oc, sr));
  fs.writeFileSync(path.join(out, 'live-offline.png'), audioSheet(oc, sr, { title: 'offline render of the same mix', marks: off.marks }));
  const seg = (chs, a, b) => chs.map((c) => c.subarray(Math.round(a * sr), Math.round(b * sr)));
  const parts = [['steps', 0.5, 3.6], ['chair', 3.8, 5.6], ['knock clear', 6.0, 6.8], ['knock occluded', 7.2, 8.0], ['cart', 8.5, 13.5], ['all', 0, 14]];
  const rows = parts.map(([name, a, b]) => {
    const x = seg([L, R], a, b), y = seg(oc, a, b), lx = loudness(x, sr), ly = loudness(y, sr), sx = spectrum(x, sr), sy = spectrum(y, sr);
    const bal = (c) => { let l = 0, r = 0; for (let i = 0; i < c[0].length; i++) { l += c[0][i] ** 2; r += c[1][i] ** 2; } return +(10 * Math.log10((r + 1e-20) / (l + 1e-20))).toFixed(1); };
    return { part: name, lufsLive: lx.momentaryMax, lufsOffline: ly.momentaryMax, centroidLive: sx.centroidHz, centroidOffline: sy.centroidHz, balanceLive: bal(x), balanceOffline: bal(y) };
  });
  const result = { browser: browserName, sampleRate: sr, lateMs: live.late.map((x) => Math.round(x * 1000)), worklet: live.info.worklet, error: live.info.error, meter: live.info.meter, buses: live.info.buses.map((b) => ({ name: b.name, reductionDb: b.reductionDb })), zones, parts: rows, analysisLive: (({ lufs, truePeakDb, stereo }) => ({ lufs, truePeakDb, stereo }))(analyze([L, R], sr)), errors: (page.logs || []).filter((l) => /error|exception/i.test(l)).slice(0, 10) };
  fs.writeFileSync(path.join(out, `live-${browserName}.json`), JSON.stringify(result, null, 1));
  console.log(JSON.stringify(result, null, 1));
} finally {
  await page?.close();
  server.closeAllConnections?.(); server.close();
  setTimeout(() => process.exit(process.exitCode || 0), 50);
}
