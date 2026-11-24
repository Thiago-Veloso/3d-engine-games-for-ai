// motor play: scripted playtests. Runs a list of steps inside the page with the real frame loop stepped manually
// (deterministic, faster than real time), and returns assertions, logs and screenshots.
export const RUNNER = String.raw`async (steps, opts) => {
  const e = window.engine.engine, scene = e.scene, dt = 1 / (opts.fps || 60);
  e.running = false;
  const report = { steps: 0, passed: [], failed: [], logs: [], shots: [], time: 0 };
  const key = (type, code) => dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true }));
  const step = (seconds) => { const n = Math.max(1, Math.round(seconds / dt)); for (let i = 0; i < n; i++) { e.frame(dt); report.time += dt; } };
  // wait, hold and until also let the page's tasks run between frames (worker results: streamed cells, textures, levels of
  // detail), as they would in real time; game time still advances by fixed steps
  const mc = new MessageChannel(), tasks = [];
  mc.port1.onmessage = () => tasks.shift()?.();
  const yieldTask = () => new Promise((r) => { tasks.push(r); mc.port2.postMessage(0); });
  const stepAsync = async (seconds) => { const n = Math.max(1, Math.round(seconds / dt)); for (let i = 0; i < n; i++) { e.frame(dt); report.time += dt; await yieldTask(); } };
  const ctx = { engine: e, scene, world: e.world, step, log: (...a) => report.logs.push(a.map(String).join(' ')),
    shot: (name, data) => report.shots.push({ name, data: data || window.engine.screenshot() }) }; // an image of the run (a data URL, e.g. a sheet made in the page)
  const run = (js) => new Function('ctx', 'engine', 'scene', 'world', 'step', 'log', 'return (async () => { return (' + js + '); })()')(ctx, e, scene, e.world, step, ctx.log);
  const runBlock = (js) => new Function('ctx', 'engine', 'scene', 'world', 'step', 'log', 'return (async () => { ' + js + ' })()')(ctx, e, scene, e.world, step, ctx.log);
  for (const s of steps) {
    report.steps++;
    try {
      if (s.do === 'wait') await stepAsync(s.seconds ?? 1);
      else if (s.do === 'hold') { const codes = [].concat(s.code); codes.forEach((c) => { e.input.keys.add(c); key('keydown', c); }); await stepAsync(s.seconds ?? 1); codes.forEach((c) => { e.input.keys.delete(c); key('keyup', c); }); }
      else if (s.do === 'tap') { [].concat(s.code).forEach((c) => { e.input.keys.add(c); key('keydown', c); step(s.seconds ?? 0.05); e.input.keys.delete(c); key('keyup', c); }); }
      else if (s.do === 'look') { e.input.inject.mouse({ dx: s.dx || 0, dy: s.dy || 0 }); step(dt); }
      else if (s.do === 'press') { // the game's action held (value: 1, an axis value or [x, y]) for seconds, then released
        [].concat(s.action).forEach((a) => e.input.inject.action(a, s.value ?? 1)); step(s.seconds ?? 0.1);
        [].concat(s.action).forEach((a) => e.input.inject.action(a, null)); step(dt);
      }
      else if (s.do === 'pad') { // a virtual gamepad: buttons and axes (+y up) held for seconds, then back at rest
        const i = s.index ?? 0; e.input.inject.pad(i, { buttons: s.buttons, axes: s.axes, type: s.type, id: s.id }); step(s.seconds ?? 0.1);
        if (s.release !== false) { e.input.inject.pad(i, { type: s.type, id: s.id }); step(dt); }
      }
      else if (s.do === 'wheel') { e.input.inject.mouse({ wheel: s.y ?? 1, wheelX: s.x ?? 0 }); step(dt); }
      else if (s.do === 'touch') { // fingers along paths of canvas points (0..1) over seconds: taps, swipes, pinches, drags
        const r = e.canvas.getBoundingClientRect(), px = (q) => [r.left + q[0] * r.width, r.top + q[1] * r.height];
        const fingers = s.fingers || [s.path || [[s.x ?? 0.5, s.y ?? 0.5]]], n = Math.max(1, Math.round((s.seconds ?? 0.1) / dt));
        const at = (path, k) => { if (path.length === 1) return px(path[0]); const u = k / n * (path.length - 1), i = Math.min(path.length - 2, Math.floor(u)), f = u - i; return px([path[i][0] + (path[i + 1][0] - path[i][0]) * f, path[i][1] + (path[i + 1][1] - path[i][1]) * f]); };
        fingers.forEach((p, j) => e.input.inject.touch(100 + j, ...at(p, 0), 'start'));
        for (let k = 1; k <= n; k++) { fingers.forEach((p, j) => e.input.inject.touch(100 + j, ...at(p, k), 'move')); step(dt); }
        fingers.forEach((p, j) => e.input.inject.touch(100 + j, ...at(p, n), 'end')); step(dt);
      }
      else if (s.do === 'click') {
        const r = e.canvas.getBoundingClientRect(), x = r.left + (s.x ?? 0.5) * r.width, y = r.top + (s.y ?? 0.5) * r.height, b = s.button ?? 0;
        for (const t of ['mousedown', 'mouseup', 'click']) e.canvas.dispatchEvent(new MouseEvent(t, { clientX: x, clientY: y, button: b, buttons: t === 'mousedown' ? 1 << b : 0, bubbles: true }));
        step(dt);
      }
      else if (s.do === 'run') await runBlock(s.js);
      else if (s.do === 'assert') {
        // only true passes: any other value fails and is shown as the details (checks written cond ? true : details or cond || details)
        const v = await run(s.js); let shown; try { shown = JSON.stringify(v); } catch { shown = String(v); }
        (v === true ? report.passed : report.failed).push((s.label || s.js) + (v === true || v === false ? '' : ' -> ' + (shown ?? String(v))));
      }
      else if (s.do === 'shot') { e.frame(dt); report.shots.push({ name: s.name || 'shot' + report.shots.length, data: window.engine.screenshot() }); }
      else if (s.do === 'until') {
        const limit = s.timeout ?? 10; let ok = false, t = 0;
        while (t < limit) { if (await run(s.js)) { ok = true; break; } await stepAsync(s.every ?? 0.1); t += s.every ?? 0.1; }
        (ok ? report.passed : report.failed).push((s.label || 'until ' + s.js) + (ok ? '' : ' (timeout ' + limit + ' s)'));
      }
      else throw new Error('unknown step ' + JSON.stringify(s));
    } catch (err) { report.failed.push('step ' + report.steps + ' (' + (s.do || '?') + ') threw: ' + (err && err.message || err)); if (opts.stopOnError) break; }
  }
  report.time = Math.round(report.time * 100) / 100;
  report.error = window.engine.error;
  return report;
}`;
