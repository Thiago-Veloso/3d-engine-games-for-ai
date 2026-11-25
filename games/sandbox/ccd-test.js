export async function addCcdTest(scene) {
  const q = new URLSearchParams(location.search);
  if (q.get('ccd') !== '1') return null;
  if (!scene.time.rate) scene.time.fixed(60);
  const at = [-15, 0, 35], speed = Number(q.get('ccdSpeed') || 120);
  const panel = await scene.build((p, k) => ({ mesh: k.box(3, 2.4, 0.02, { base: true }), material: { name: 'ccd panel', color: '#cfd8dc', roughness: 0.15 }, collider: { type: 'box', size: [3, 2.4, 0.02] } }));
  const frame = await scene.build((p, k) => ({ mesh: k.box(0.08, 2.5, 0.08, { base: true }).translate(-1.54, 0, 0).merge(k.box(0.08, 2.5, 0.08, { base: true }).translate(1.54, 0, 0)), material: { name: 'ccd frame', color: '#2b2d31', roughness: 0.5 } }));
  scene.add(panel, { position: at }); scene.add(frame, { position: at });
  const ball = (color) => scene.build((p, k) => ({ mesh: k.sphere(0.07, { widthSegments: 16, heightSegments: 10 }), material: { name: 'ccd ball ' + color, color, roughness: 0.4 }, collider: { type: 'sphere', radius: 0.07, restitution: 0, friction: 0.9, density: 7800 } }), { color });
  const fast = await ball('#3fae5a'), plain = await ball('#d9432c');
  const shots = [], count = { ccd: { stopped: 0, through: 0 }, plain: { stopped: 0, through: 0 } };
  let n = 0;
  scene.system((w, h, tick) => {
    if (tick % 20 === 0) {
      const ccd = n % 2 === 0, y = 0.4 + ((n * 0.37) % 1.6), x = at[0] - 1.2 + ((n * 0.61) % 2.4);
      const id = scene.add(ccd ? fast : plain, { position: [x, y, at[2] + 6.3 + (n % 7) * 0.13], static: false, body: { type: 'dynamic', ccd, velocity: [0, 0, -speed] } });
      shots.push({ id, ccd, tick }); n++;
    }
    for (let i = shots.length - 1; i >= 0; i--) {
      const s = shots[i], age = tick - s.tick;
      if (age >= 30 && !s.counted) { s.counted = true; const c = count[s.ccd ? 'ccd' : 'plain']; if (w.get(s.id, 'transform').position[2] < at[2]) c.through++; else c.stopped++; }
      if (age > 240) { w.destroy(s.id); shots.splice(i, 1); }
    }
  }, 0, { fixed: true });
  scene.engine.ccdTest = { count, shots };
  return count;
}
