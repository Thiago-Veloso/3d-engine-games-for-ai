const out = [];
const sk2 = window.engine.skeletons()[0], id2 = sk2.id ?? sk2.entity, g = scene.skeleton(id2).motion.gear;
for (let i = 0; i < 400; i++) {
  await new Promise((r) => setTimeout(r, 100));
  const p = scene.world.get(id2, 'transform').position, t = window.__wTarget, sp = Math.hypot(scene.skeleton(id2).motion.walker.vx, scene.skeleton(id2).motion.walker.vz);
  const b = Math.round(Math.atan2(p[0] - t[0], p[2] - t[2]) * 180 / Math.PI), d = +Math.hypot(p[0] - t[0], p[2] - t[2]).toFixed(2), yaw = Math.round(scene.world.get(id2, 'transform').rotation[1]);
  const job = scene.skeleton(id2).motion.worker.job;
  if (sp < 0.05 && g.busy !== 'draw') { const k = `${b}|${d}`; if (out[out.length - 1]?.k !== k) out.push({ k, bearing: b, dist: d, yaw, t: i / 10 }); }
  if (!job) break;
}
return out.map(({ k, ...o }) => o);
