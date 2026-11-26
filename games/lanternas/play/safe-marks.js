import { lantern as T } from './tuning.js';

const MODULE = '/games/lanternas/textures/marks.js';
const clamp01 = (v) => Math.max(0, Math.min(1, v));

const fadeAt = (hour, [full, gone]) => clamp01((gone - hour) / (gone - full));

export function markSafeZones(scene, kit, run) {
  const M = T.safeMark, size = T.safeRadius * 2 * M.scale;
  const texture = kit.tex('safeRing', {}, { module: MODULE });
  const marks = run.lanterns.list.map((l) => ({
    lantern: l, shown: 0, set: -1,
    decal: scene.decal({ position: l.position.slice(), size: [size, M.depth, size], texture, color: '#ffffff', opacity: 0, albedo: M.albedo, normal: 0, roughness: 0, edgeFade: 0.2, angleFade: 0.05 }),
  }));
  scene.system((world, dt) => {
    const day = fadeAt(run.hour, M.fade);
    for (const m of marks) {
      const want = m.lantern.lit && run.phase !== 'lost' ? 1 : 0;
      m.shown += (want - m.shown) * (1 - Math.exp(-M.rise * dt));
      const o = Math.round(m.shown * day * M.opacity * 100) / 100;
      if (o !== m.set) { m.set = o; m.decal.set({ opacity: o }); }
    }
  }, 1);
  return marks;
}
