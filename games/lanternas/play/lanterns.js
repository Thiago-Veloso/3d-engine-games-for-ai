import { lantern as T } from './tuning.js';

export function createLanterns(scene, { points, variants }) {
  const pairOf = (index) => variants[index % variants.length];
  const world = scene.world;
  const list = points.map((pt, index) => {
    const id = scene.add(pairOf(index).unlit, { position: pt.position.slice(), rotation: [0, pt.yaw || 0, 0], static: false, name: 'lantern ' + (index + 1) });
    const lamp = [pt.position[0], pt.position[1] + T.lampHeight, pt.position[2]];
    const light = scene.light({ position: lamp, color: T.color, intensity: T.intensity, range: T.range, flicker: T.flicker, shadow: T.shadow, name: 'lantern light ' + (index + 1) });
    Object.assign(world.get(light, 'light'), { intensity: 0, range: T.offRange });
    return { index, id, light, lamp, position: pt.position, lit: false };
  });
  const lanterns = {
    list,
    get count() { return list.reduce((n, l) => n + (l.lit ? 1 : 0), 0); },
    nearestUnlit(p, reach = T.reach) {
      let best = null, bd = reach;
      for (const l of list) {
        if (l.lit) continue;
        const d = Math.hypot(l.position[0] - p[0], l.position[2] - p[2]);
        if (d < bd) { bd = d; best = l; }
      }
      return best;
    },
    safeAt(x, z, margin = 0) {
      const r = T.safeRadius + margin;
      for (const l of list) if (l.lit && (l.position[0] - x) ** 2 + (l.position[2] - z) ** 2 < r * r) return l;
      return null;
    },
    async light(l) {
      if (l.lit) return;
      l.lit = true;
      Object.assign(world.get(l.light, 'light'), { intensity: T.intensity, range: T.range });
      const s = T.sparks;
      world.create({ particles: { kind: 'burst', position: l.lamp.slice(), count: s.count, size: s.size, life: s.life, speed: s.speed, gravity: s.gravity, color: s.color, emissive: s.emissive, upward: s.upward } });
      await scene.setAsset(l.id, pairOf(l.index).lit);
    },
    reset() {
      const was = list.filter((l) => l.lit);
      for (const l of was) { l.lit = false; Object.assign(world.get(l.light, 'light'), { intensity: 0, range: T.offRange }); }
      return Promise.all(was.map((l) => scene.setAsset(l.id, pairOf(l.index).unlit)));
    },
  };
  return lanterns;
}
