import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../cli/lib/server.mjs';
import { launch } from '../../cli/lib/chrome.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };

export const LIGHTS = {
  sun: { label: 'sunny exterior 15:30', env: { time: 15.5, clouds: 0.12, sunIntensity: 1 } },
  low: { label: 'low sun 17:00', env: { time: 17, clouds: 0.1, sunIntensity: 1 } },
  overcast: { label: 'overcast exterior', env: { time: 13, clouds: 1, sunIntensity: 0.04, haze: 2, exposure: 1.6 } },
  lamp: { label: 'interior, one warm lamp', env: { time: 23, sunIntensity: 0, clouds: 0.3, exposure: 2.2, warmth: -0.3, sky: { ambient: 0.04, reflections: 0.1 } },
    lamp: { position: [0.75, 1.45, 0.85], color: '#ffc48a', intensity: 4, range: 6, shadow: true } },
};

const CAMS = {
  '3q': { position: [1.45, 1.35, 1.8], target: [0, 0.48, 0], lens: 50 },
  '3q-back': { position: [-1.5, 1.4, -1.65], target: [0, 0.5, -0.05], lens: 50 },
  front: { position: [0, 0.75, 2.4], target: [0, 0.49, 0], lens: 85 },
  seat: { position: [0.22, 0.78, 0.55], target: [0, 0.44, 0.04], lens: 50 },
  'seat-edge': { position: [0.3, 0.52, 0.52], target: [0.02, 0.43, 0.22], lens: 85 },
  joint: { position: [0.62, 0.34, 0.62], target: [0.215, 0.28, 0.2], lens: 85 },
  crest: { position: [0.28, 1.05, 0.45], target: [-0.04, 0.9, -0.26], lens: 85 },
  'crest-back': { position: [-0.5, 1.15, -0.7], target: [-0.16, 0.9, -0.26], lens: 85 },
  stretcher: { position: [0.36, 0.42, 0.45], target: [0.03, 0.16, 0.02], lens: 85 },
  foot: { position: [0.5, 0.12, 0.62], target: [0.21, 0.04, 0.22], lens: 85 },
  'seat-macro': { position: [0.05, 0.56, 0.12], target: [0.0, 0.435, 0.0], lens: 85 },
  'peg-macro': { position: [0.33, 0.43, 0.42], target: [0.207, 0.4, 0.24], lens: 100 },
  'leg-top': { position: [0.0, 1.13, -0.12], target: [-0.19, 0.975, -0.28], lens: 85 },
  tenon: { position: [0.42, 0.22, 0.48], target: [0.214, 0.155, 0.242], lens: 100 },
  macro: { position: [0.33, 0.36, 0.38], target: [0.215, 0.33, 0.23], lens: 100 },
};

export const SETS = {
  round: [['3q', 'sun'], ['3q', 'overcast'], ['3q-back', 'low'], ['seat', 'sun'], ['joint', 'overcast'], ['stretcher', 'sun'], ['3q', 'lamp'], ['crest', 'lamp']],
  close: [['seat', 'low'], ['seat-edge', 'sun'], ['crest', 'sun'], ['crest-back', 'overcast'], ['stretcher', 'overcast'], ['foot', 'sun'], ['macro', 'sun'], ['joint', 'lamp']],
  macros: [['seat-macro', 'sun'], ['peg-macro', 'sun'], ['leg-top', 'overcast'], ['tenon', 'sun']],
  lights: [['3q', 'sun'], ['3q', 'low'], ['3q', 'overcast'], ['3q', 'lamp'], ['front', 'sun'], ['front', 'overcast']],
};

const set = arg('set', 'round'), asset = arg('asset', 'lab/chair/textured'), params = arg('params', '{}'), out = path.resolve(arg('out', `out/lab/chair/${set}.png`));
const [cw, ch] = arg('cell', '640x420').split('x').map(Number), debug = arg('debug', ''), q = arg('q', 'high');
const views = (arg('views') ? JSON.parse(arg('views')) : SETS[set]).map(([c, l]) => ({ cam: CAMS[c], camName: c, light: LIGHTS[l], lightName: l }));

const { server, url } = await startServer(ROOT);
const page = await launch({ width: 1280, height: 860 });
try {
  const qs = new URLSearchParams({ game: 'sandbox', asset: '/lab/chair/chair.js', params: '{}', q });
  const compress = process.argv.includes('--compress');
  await page.navigate(url + '/view.html?' + qs);
  for (let i = 0; i < 2400; i++) {
    const s = await page.evaluate('({ ready: !!window.engine?.ready, error: window.engine?.error || window.viewerError || null })');
    if (s.error) throw new Error(s.error + '\n' + page.logs.slice(-15).join('\n'));
    if (s.ready) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const png = await page.evaluate(`(async () => {
    await window.viewer.loaded; const E = window.engine, e = E.engine, scene = e.scene;
    await E.idle(4);
    E.setRendering({ antialias: 'taa', ao: { intensity: 1, radius: 0.35 }, textures: { compress: ${compress} } });
    for (const it of E.list()) if (String(it.asset || '').includes('chair.js')) e.world.destroy(it.id);
    const tb = performance.now(), A = await scene.asset(${JSON.stringify('/' + asset.replace(/\.js$/, '') + '.js')}, ${params}), bms = Math.round(performance.now() - tb);
    scene.add(A);
    await E.idle(12);
    const seen = new Set(), BPP = (f) => (/^bc[1-7]|astc|etc2/.test(f) ? (/bc1|bc4|etc2-rgb8unorm/.test(f) ? 0.5 : 1) : /rgba16f|rg32/.test(f) ? 8 : /rgba8|bgra8|rg16|r32/.test(f) ? 4 : /rg8/.test(f) ? 2 : 1);
    let bytes = 0; const sets = [];
    const walk = (o, depth) => { if (!o || depth > 3) return; if (typeof GPUTexture !== 'undefined' && o instanceof GPUTexture) { if (seen.has(o)) return; seen.add(o); let b = 0, w = o.width, h = o.height; for (let i = 0; i < o.mipLevelCount; i++) { b += Math.max(1, w) * Math.max(1, h) * o.depthOrArrayLayers * BPP(o.format); w >>= 1; h >>= 1; } bytes += b; sets.push(o.format + ' ' + o.width + 'x' + o.depthOrArrayLayers + ' ' + (b / 1048576).toFixed(2) + 'MB'); return; }
      if (Array.isArray(o)) { for (const x of o) walk(x, depth + 1); return; } if (typeof o === 'object' && depth < 3) for (const k of Object.keys(o)) { if (k === 'spec' || k === 'buffer' || k === 'layerBuffer' || k === 'bindGroup') continue; walk(o[k], depth + 1); } };
    for (const pt of A.parts) walk(pt.material, 0);
    const chairMem = { MB: +(bytes / 1048576).toFixed(2), textures: sets, buildMs: bms, materials: A.parts.length, triangles: A.triangles };
    const base = JSON.parse(JSON.stringify(e.env)), views = ${JSON.stringify(views)}, debug = ${JSON.stringify(debug)};
    const t0 = performance.now();
    let lamp = null;
    const list = views.map((v) => ({ label: v.light.label + ' / ' + v.camName + (debug ? ' / ' + debug : ''), position: v.cam.position, target: v.cam.target,
      before: async () => {
        const env = JSON.parse(JSON.stringify(base));
        for (const [k, x] of Object.entries(v.light.env)) env[k] = x && typeof x === 'object' && !Array.isArray(x) ? { ...(env[k] || {}), ...x } : x;
        E.setEnv(env);
        if (v.light.lamp) lamp = scene.light(v.light.lamp);
        e.camera.fov = 2 * Math.atan(12 / v.cam.lens); e.camera.near = 0.01;
        E.setCamera({ position: v.cam.position, target: v.cam.target });
        if (debug) E.debugView(debug);
        await E.idle(16);
      },
      after: () => { if (lamp !== null) { e.world.destroy(lamp); lamp = null; } if (debug) E.debugView(''); } }));
    const img = await E.contactSheet(list, { cols: ${views.length > 4 ? 2 : Math.min(2, views.length)}, width: ${cw}, height: ${ch}, title: ${JSON.stringify(asset + ' ' + params)} });
    return { img, chairMem, ms: Math.round(performance.now() - t0), issues: E.issues(), tex: E.memory().textureMB };
  })()`, { timeout: 600000 });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(png.img.split(',')[1], 'base64'));
  console.log(JSON.stringify({ image: out, chair: png.chairMem, ms: png.ms, sceneTextureMB: png.tex, errors: png.issues.errors.slice(0, 4).map((x) => String(x).slice(0, 400)), warnings: png.issues.warnings.slice(0, 8).map((x) => String(x).slice(0, 300)) }, null, 1));
  const errs = page.logs.filter((l) => /^\[(error|exception)\]/.test(l));
  if (errs.length) console.log(errs.slice(0, 4).map((x) => x.slice(0, 400)).join('\n'));
} finally {
  await page.close();
  server.closeAllConnections?.(); server.close();
}
setTimeout(() => process.exit(0), 50);
