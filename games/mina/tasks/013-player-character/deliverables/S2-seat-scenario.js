const seat = window.__minaSeat || 'stump';
const at = seat === 'log' ? [-0.8, -8.8] : [2.7, -9.3];
const wait = async (f) => { for (let i = 0; i < 1200 && !f(); i++) await new Promise((r) => setTimeout(r, 100)); };
await wait(() => window.engine.skeletons?.().length && scene.skeleton(window.engine.skeletons()[0].id ?? window.engine.skeletons()[0].entity).motion?.walker?.ready);
const sk = window.engine.skeletons()[0], id = sk.id ?? sk.entity, m = scene.skeleton(id).motion, w = m.walker, nav = scene.engine.navmeshes[0];
const target = window.engine.list().find((e) => new RegExp(`(^|/)${seat}(\\.js)?$`).test(e.asset || '') && Math.hypot(scene.world.get(e.id ?? e.entity, 'transform').position[0] - at[0], scene.world.get(e.id ?? e.entity, 'transform').position[2] - at[1]) < 0.3);
const tid = target.id ?? target.entity;
let clock = 0, started = false, seatedAt = null, stood = false;
const away = () => { const p = scene.world.get(id, 'transform').position, n = nav.nearest([at[0] + 0.4, p[1], at[1] + 2.2]); w.wait = m.stand(); Object.assign(w, { path: nav.findPath(p, n.point).points, at: 0, went: 0, long: false, face: null, task: null }); };
scene.system((ww, dt) => {
  clock += dt;
  if (!started && clock >= 0.5) { started = true; m.workOn(tid); }
  if (seatedAt == null && m.state.mode === 'seated') seatedAt = clock;
  if (!stood && seatedAt != null && clock >= seatedAt + (window.__minaSeated || 20)) { stood = true; away(); }
}, -5);
