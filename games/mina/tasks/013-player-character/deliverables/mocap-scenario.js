const view = window.__minaView || 'game';
const walk = await import('/games/mina/play/walk.js');
if (view === 'close') Object.assign(walk.FOLLOW, { offset: [2.3, 1.25, 2.9], lookHeight: 0.75, deadZone: 0, settle: 9, heightSettle: 9, fov: 34, bounds: { x: [-99, 99], z: [-99, 99] } });
if (view === 'close') scene.camera({ fov: 34 });
const wait = async (f) => { for (let i = 0; i < 1200 && !f(); i++) await new Promise((r) => setTimeout(r, 100)); };
await wait(() => window.engine.skeletons?.().length && scene.skeleton(window.engine.skeletons()[0].id ?? window.engine.skeletons()[0].entity).motion?.walker);
const sk = window.engine.skeletons()[0], id = sk.id ?? sk.entity, m = scene.skeleton(id).motion, w = m.walker;
const here = () => scene.world.get(id, 'transform').position;
const go = (to, { long = false, face = null, task = null, via = [] } = {}) => {
  const p = here();
  w.path = [[p[0], p[1], p[2]], ...via.map((q) => [q[0], p[1], q[1]]), [to[0], p[1], to[1]]]; w.at = 1; w.went = 0; w.long = long; w.face = face; w.task = task; w.speak = false;
};
const faceTo = (from, at) => Math.atan2(at[0] - from[0], at[1] - from[1]);
const top = (x, z) => { const h = scene.physics.raycast([x, 3, z], [0, -1, 0], 6, { filter: (c) => c.name !== 'walk bound' }); return h ? h.point[1] : 0.4; };
const cam = (o) => { if (view === 'close') walk.FOLLOW.offset = o; };
const steps = (window.__minaSteps || [
  [0, () => cam([3.2, 1.0, 0.6])],
  [11.0, () => cam([2.2, 1.0, 2.3])],
  [17.6, () => cam([2.6, 1.1, 1.6])],
  [22.5, () => cam([-2.3, 1.05, 1.9])],
  [34.5, () => cam([-2.0, 1.0, 1.8])],
  [1.0, () => go([-1.0, -2.0], { long: true })],
  [7.5, () => go([-1.6, -5.5])],
  [11.0, () => go([-2.69, -4.46], { face: faceTo([-2.69, -4.46], [-3.6, -3.6]), task: { tool: 'pickaxe', style: 'down', at: [-3.6, 0, -3.6], hit() {} } })],
  [17.5, () => go([-10.39, -2.79], { via: [[-2.2, -3.2], [-5.2, -2.6], [-8.6, -3.4]], face: faceTo([-10.39, -2.79], [-9.4, -1.8]), task: { tool: 'axe', style: 'side', at: [-9.4, 0, -1.8], hit() {} } })],
  [31.5, () => go([-1.34, -8.33], { long: true, via: [[-6.5, -4.6]], face: faceTo([-0.8, -8.8], [-1.34, -8.33]), task: { seat: [-0.8, top(-0.8, -8.8), -8.8] } })],
  [41.5, () => { m.stand(); w.wait = 0.55; go([-2.4, -6.4]); }],
]).slice().sort((a, b) => a[0] - b[0]);
let clock = 0;
scene.system((ww, dt) => { clock += dt; while (steps.length && clock >= steps[0][0]) { try { steps.shift()[1](); } catch (e) { console.warn('step', e.message); } } }, -5);
