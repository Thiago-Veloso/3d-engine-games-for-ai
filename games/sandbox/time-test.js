export async function addTimeTest(scene, kit) {
  const q = new URLSearchParams(location.search);
  if (q.get('timetest') !== '1') return null;
  const at = [15, 0, -32], T = scene.time;
  T.fixed(60);
  const plank = await scene.build((p, k) => ({ mesh: k.box(5, 0.25, 2.4, { radius: 0.02 }), material: { name: 'time ramp', color: '#8a6a48', roughness: 0.7 }, collider: { type: 'box', size: [5, 0.25, 2.4], center: [0, -0.125, 0] } }));
  scene.add(plank, { position: [at[0], 1.6, at[2]], rotation: [0, 0, -18] });
  const colors = ['#d8442c', '#e0a22a', '#3f8fd1', '#57a85a', '#9a5bd1'];
  const balls = await Promise.all(colors.map((c, i) => scene.build((p, k) => ({ mesh: k.sphere(0.22, { widthSegments: 24, heightSegments: 16 }), material: { name: 'time ball ' + i, color: c, roughness: 0.35 }, collider: { type: 'sphere', radius: 0.22, restitution: 0.45 } }), { i })));
  const live = [];
  let n = 0;
  const drop = () => {
    for (let i = 0; i < 5; i++) {
      const id = scene.add(balls[(n + i) % 5], { position: [at[0] + 1.4 + i * 0.12, 5 + i * 0.55, at[2] - 0.8 + ((n * 7 + i * 3) % 5) * 0.4], body: 'dynamic', static: false });
      live.push(id);
    }
    n++;
    while (live.length > 30) scene.world.destroy(live.shift());
  };
  scene.state.register('time-test', { save: () => ({ n, live: live.slice() }), load: (s) => { n = s.n; live.length = 0; live.push(...s.live); } });
  scene.system((w, h, tick) => { if (tick % 150 === 0) drop(); }, 0, { fixed: true });

  scene.debugKeys({ rayTracing: null });
  const ring = [], keep = 50;
  let rewinding = false, slow = null;
  scene.system(() => {
    if (rewinding) { const s = ring.pop(); if (s) scene.restore(s); if (!ring.length) rewinding = false; return; }
    if (T.tick % 6 === 0 && ring[ring.length - 1]?.tick !== T.tick) { ring.push(scene.snapshot({ camera: false })); if (ring.length > keep) ring.shift(); }
  }, -100, 'real');
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyT') { if (slow) { slow.stop(0.3); slow = null; } else slow = T.slow(0.2, { fadeIn: 0.3 }); }
    if (e.code === 'KeyY') T.hitstop(0.12, { fade: 0.05 });
    if (e.code === 'KeyP') T.paused = !T.paused;
    if (e.code === 'KeyR') rewinding = true;
  });
  addEventListener('keyup', (e) => { if (e.code === 'KeyR') rewinding = false; });
  scene.engine.timeTest = { drop, ring };
  return { drop };
}
