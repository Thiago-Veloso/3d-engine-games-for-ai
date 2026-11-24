// In-game benchmark (?bench=1): flies a fixed camera path, measures frame times (average, p95, p99, hitches), GPU time
// when the browser reports it, and the cost of each feature (A/B/A). Shows the result and sends it to the dev server
// (POST /__bench, saved under out/bench/) so results from any browser (Safari, Firefox, Chrome) can be compared.
const sleepFrames = (n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });

/** Diagnosis (?bench=diag): changes engine configuration instead of game features, to find browser-specific costs. */
export async function runDiagnosis(e) {
  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;right:12px;top:12px;z-index:9;background:rgba(10,12,14,.85);color:#e8ecef;font:12px/1.5 ui-monospace,Menlo,monospace;padding:12px 14px;border-radius:8px;white-space:pre;max-width:46vw';
  document.body.append(panel);
  while (e.textures.busy) await new Promise((r) => setTimeout(r, 200));
  await sleepFrames(20);
  const r = e.renderer, all = ['shadows', 'reflection', 'water', 'alphaTest', 'maxDistance', 'terrain', 'sky', 'opaque', 'particles', 'bloom'];
  const median = async (n = 24) => { await sleepFrames(6); const ts = []; let l = performance.now(); await new Promise((res) => { let k = 0; const f = () => { const t = performance.now(); ts.push(t - l); l = t; if (++k < n) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); }); ts.sort((a, b) => a - b); return +ts[ts.length >> 1].toFixed(1); };
  const ts0 = r.tsQuery, q0 = { ...r.q }, timing0 = r.timing;
  const configs = [
    ['base', () => {}],
    ['GPU timers on', () => { r.timing = true; }],
    ['no MSAA', () => { r.q.msaa = 1; r.size = [0, 0]; }],
    ['half resolution', () => { r.q.renderScale = 0.5; r.size = [0, 0]; }],
    ['no post (bloom)', () => { r.skip = new Set(['bloom']); }],
    ['empty scene', () => { r.skip = new Set(all); }],
    ['empty + no MSAA', () => { r.skip = new Set(all); r.q.msaa = 1; r.size = [0, 0]; }],
    ['no shadows (cascades 0)', () => { r.q.cascades = 0; }],
    ['no reflection', () => { r.q.reflection = 0; r.size = [0, 0]; }],
    ['scene, no MSAA', () => { r.q.msaa = 1; r.size = [0, 0]; }],
  ];
  const out = { userAgent: navigator.userAgent, game: e.gameName, quality: r.qualityName, diagnosis: {} };
  for (const [name, apply] of configs) {
    r.q = { ...q0 }; r.size = [0, 0]; r.skip = new Set(); r.tsQuery = ts0; r.timing = timing0;
    apply();
    panel.textContent = 'Diagnosis: ' + name + '...\n' + JSON.stringify(out.diagnosis, null, 1);
    out.diagnosis[name] = await median();
  }
  r.q = { ...q0 }; r.size = [0, 0]; r.skip = new Set(); r.tsQuery = ts0; r.timing = timing0;
  let sent = false; try { sent = (await fetch('/__bench', { method: 'POST', body: JSON.stringify({ ...out, quality: r.qualityName + '-diag' }) })).ok; } catch {}
  panel.textContent = 'Diagnosis (median frame ms)\n' + Object.entries(out.diagnosis).map(([k, v]) => k.padEnd(30) + v).join('\n') + (sent ? '\n\nSent.' : '');
  return out;
}

export async function runBench(e, { seconds = 12 } = {}) {
  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;right:12px;top:12px;z-index:9;background:rgba(10,12,14,.85);color:#e8ecef;font:12px/1.5 ui-monospace,Menlo,monospace;padding:12px 14px;border-radius:8px;white-space:pre;max-width:46vw;max-height:90vh;overflow:auto';
  document.body.append(panel);
  const say = (t) => { panel.textContent = t; };
  say('Benchmark: waiting for textures...');
  while (e.textures.busy) await new Promise((r) => setTimeout(r, 200));
  await sleepFrames(30);

  // camera path: around the start point, looking at the scene
  const c = e.camera, start = c.position.slice(), yaw0 = c.yaw;
  e.player.mode = 'fly'; e.player.enabled = false;
  const path = (u) => {
    const a = yaw0 + u * Math.PI * 2, r = 18;
    c.position = [start[0] + Math.sin(a) * r, start[1] + 6 + Math.sin(u * Math.PI * 4) * 3, start[2] + Math.cos(a) * r];
    c.yaw = a + Math.PI * 0.85; c.pitch = -0.12;
  };
  const frames = [];
  let last = performance.now(), t0 = last;
  const run = (secs) => new Promise((resolve) => {
    const startT = performance.now();
    const step = () => {
      const now = performance.now(); frames.push(now - last); last = now;
      path(((now - t0) / 1000 / seconds) % 1);
      if (now - startT < secs * 1000) requestAnimationFrame(step); else resolve();
    };
    requestAnimationFrame(step);
  });
  say('Benchmark: flying the path (' + seconds + ' s)...');
  frames.length = 0; last = performance.now();
  await run(seconds);
  // GPU time, measured after the flight so the timers do not weigh on the frame times above
  const timing0 = e.renderer.timing; e.renderer.timing = true; await sleepFrames(60); const gpuMs = e.renderer.stats.gpuMs; e.renderer.timing = timing0;
  const sorted = frames.slice(1).sort((a, b) => a - b), pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
  const avg = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  const result = {
    userAgent: navigator.userAgent, game: e.gameName, quality: e.renderer.qualityName, resolution: [e.renderer.w, e.renderer.h],
    gpuTiming: !!e.renderer.tsQuery, frames: sorted.length, fps: +(1000 / avg).toFixed(1),
    frameMs: { avg: +avg.toFixed(2), p50: +pct(0.5).toFixed(2), p95: +pct(0.95).toFixed(2), p99: +pct(0.99).toFixed(2), max: +sorted[sorted.length - 1].toFixed(2) },
    hitches: sorted.filter((x) => x > 33.4).length, gpuMs: +gpuMs.toFixed(2), cpuMs: +e.renderer.stats.cpuMs.toFixed(2),
    draws: e.renderer.stats.draws, triangles: e.renderer.stats.triangles, cost: {},
  };
  // feature cost by frame time (works without GPU timing): A/B/A on a fixed view
  path(0.1);
  const measure = async (skip) => {
    e.renderer.skip = new Set(skip ? [skip] : []);
    await sleepFrames(20);
    const ts = []; let l = performance.now();
    await new Promise((r) => { let k = 0; const f = () => { const n = performance.now(); ts.push(n - l); l = n; if (++k < 60) requestAnimationFrame(f); else r(); }; requestAnimationFrame(f); });
    ts.sort((a, b) => a - b); return ts[Math.floor(ts.length / 2)];
  };
  for (const f of ['shadows', 'reflection', 'water', 'alphaTest', 'maxDistance', 'terrain', 'sky', 'bloom', 'opaque']) {
    say('Benchmark: measuring ' + f + '...');
    const a = await measure(null), b = await measure(f), d = await measure(null);
    result.cost[f] = +(((a + d) / 2) - b).toFixed(2);
  }
  e.renderer.skip = new Set();
  e.player.enabled = true;
  const text = `Benchmark ${result.game} (${result.quality}, ${result.resolution.join('x')})\n` +
    `fps ${result.fps}   frame avg ${result.frameMs.avg} ms   p95 ${result.frameMs.p95}   p99 ${result.frameMs.p99}   hitches ${result.hitches}\n` +
    `gpu ${result.gpuTiming ? result.gpuMs + ' ms' : 'n/a in this browser'}   cpu ${result.cpuMs} ms   draws ${result.draws}\n` +
    `feature cost (ms of frame time):\n` + Object.entries(result.cost).map(([k, v]) => `  ${k.padEnd(11)} ${v}`).join('\n');
  let sent = false;
  try { const r = await fetch('/__bench', { method: 'POST', body: JSON.stringify(result) }); sent = r.ok; } catch {}
  say(text + (sent ? '\n\nSent to the dev server (out/bench/).' : '\n\n(Not sent: open the game from the dev server to save results.)'));
  window.benchResult = result;
  return result;
}
