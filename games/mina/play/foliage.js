import { BEND_SLOTS } from '../shapes/plants.js';

export const BEND = { radius: 0.8, push: 1.1, flatten: 0.4, trailEvery: 0.12, recover: 4.5, wobble: 9 };

export function foliageBend(scene, models, sources) {
  const mats = new Map();
  for (const model of models) for (const part of model?.parts || []) {
    const m = part.material;
    if (m?.spec?.shader?.vertex?.includes('mat.user[3].x')) mats.set(m.id, m);
  }
  const list = [...mats.values()];
  const trail = [];
  let last = -1;
  return scene.system((world, dt, time) => {
    const now = sources.map((s) => (typeof s === 'function' ? s(time) : s)).filter(Boolean);
    if (time - last >= BEND.trailEvery && now.length) {
      last = time;
      trail.unshift({ p: [...now[0]], t: time });
      if (trail.length > BEND_SLOTS - 1) trail.length = BEND_SLOTS - 1;
    }
    const slots = [];
    for (const p of now.slice(0, BEND_SLOTS)) slots.push([p[0], p[1], p[2], 1]);
    for (const tr of trail) {
      if (slots.length >= BEND_SLOTS) break;
      const age = time - tr.t;
      slots.push([tr.p[0], tr.p[1], tr.p[2], Math.exp(-age * BEND.recover) * Math.cos(age * BEND.wobble) * 0.8]);
    }
    while (slots.length < BEND_SLOTS) slots.push([0, -100, 0, 0]);
    const params = [...slots.flat(), BEND.radius, BEND.push, BEND.flatten, 0];
    for (const m of list) { m.spec.params = params; scene.engine.renderer.writeMaterial(m); }
  });
}
