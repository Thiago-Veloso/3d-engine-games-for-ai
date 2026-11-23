// motor play: scripted playtests. Runs a list of steps inside the page with the real frame loop stepped manually
// (deterministic, faster than real time), and returns assertions, logs and screenshots.
export const RUNNER = String.raw`async (steps, opts) => {
  const e = window.engine.engine, scene = e.scene, dt = 1 / (opts.fps || 60);
  e.running = false;
  const report = { steps: 0, passed: [], failed: [], logs: [], shots: [], time: 0 };
  const key = (type, code) => dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true }));
  const step = (seconds) => { const n = Math.max(1, Math.round(seconds / dt)); for (let i = 0; i < n; i++) { e.frame(dt); report.time += dt; } };
  const ctx = { engine: e, scene, world: e.world, step, log: (...a) => report.logs.push(a.map(String).join(' ')) };
  const run = (js) => new Function('ctx', 'engine', 'scene', 'world', 'step', 'log', 'return (async () => { return (' + js + '); })()')(ctx, e, scene, e.world, step, ctx.log);
  const runBlock = (js) => new Function('ctx', 'engine', 'scene', 'world', 'step', 'log', 'return (async () => { ' + js + ' })()')(ctx, e, scene, e.world, step, ctx.log);
  for (const s of steps) {
    report.steps++;
    try {
      if (s.do === 'wait') step(s.seconds ?? 1);
      else if (s.do === 'hold') { const codes = [].concat(s.code); codes.forEach((c) => { e.input.keys.add(c); key('keydown', c); }); step(s.seconds ?? 1); codes.forEach((c) => { e.input.keys.delete(c); key('keyup', c); }); }
      else if (s.do === 'tap') { [].concat(s.code).forEach((c) => { e.input.keys.add(c); key('keydown', c); step(s.seconds ?? 0.05); e.input.keys.delete(c); key('keyup', c); }); }
      else if (s.do === 'look') { e.input.dx += s.dx || 0; e.input.dy += s.dy || 0; step(dt); }
      else if (s.do === 'click') {
        const r = e.canvas.getBoundingClientRect(), x = r.left + (s.x ?? 0.5) * r.width, y = r.top + (s.y ?? 0.5) * r.height, b = s.button ?? 0;
        for (const t of ['mousedown', 'mouseup', 'click']) e.canvas.dispatchEvent(new MouseEvent(t, { clientX: x, clientY: y, button: b, buttons: t === 'mousedown' ? 1 << b : 0, bubbles: true }));
        step(dt);
      }
      else if (s.do === 'run') await runBlock(s.js);
      else if (s.do === 'assert') {
        const v = await run(s.js); (v ? report.passed : report.failed).push((s.label || s.js) + (v === true || v === false ? '' : ' -> ' + JSON.stringify(v)));
      }
      else if (s.do === 'shot') { e.frame(dt); report.shots.push({ name: s.name || 'shot' + report.shots.length, data: e.canvas.toDataURL('image/png') }); }
      else if (s.do === 'until') {
        const limit = s.timeout ?? 10; let ok = false, t = 0;
        while (t < limit) { if (await run(s.js)) { ok = true; break; } step(s.every ?? 0.1); t += s.every ?? 0.1; }
        (ok ? report.passed : report.failed).push((s.label || 'until ' + s.js) + (ok ? '' : ' (timeout ' + limit + ' s)'));
      }
      else throw new Error('unknown step ' + JSON.stringify(s));
    } catch (err) { report.failed.push('step ' + report.steps + ' (' + (s.do || '?') + ') threw: ' + (err && err.message || err)); if (opts.stopOnError) break; }
  }
  report.time = Math.round(report.time * 100) / 100;
  report.error = window.engine.error;
  return report;
}`;
