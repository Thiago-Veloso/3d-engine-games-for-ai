import { lantern as T } from './tuning.js';

export function createLanterns(scene, { points, unlit, lit }) {
  const world = scene.world;
  const list = points.map((pt, index) => {
    const id = scene.add(unlit, { position: pt.position.slice(), rotation: [0, pt.yaw || 0, 0], name: 'lantern ' + (index + 1) });
    const lamp = [pt.position[0], pt.position[1] + T.lampHeight, pt.position[2]];
    const light = scene.light({ position: lamp, color: T.color, intensity: T.intensity, range: T.range, flicker: T.flicker, shadow: T.shadow, name: 'lantern light ' + (index + 1) });
    world.get(light, 'light').enabled = false;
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
      world.get(l.light, 'light').enabled = true;
      const s = T.sparks;
      world.create({ particles: { kind: 'burst', position: l.lamp.slice(), count: s.count, size: s.size, life: s.life, speed: s.speed, gravity: s.gravity, color: s.color, emissive: s.emissive, upward: s.upward } });
      await scene.setAsset(l.id, lit);
    },
    reset() {
      const was = list.filter((l) => l.lit);
      for (const l of was) { l.lit = false; world.get(l.light, 'light').enabled = false; }
      return Promise.all(was.map((l) => scene.setAsset(l.id, unlit)));
    },
  };
  return lanterns;
}
