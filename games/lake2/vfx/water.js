// Lake2 water effects, one module so every splash and bubble shares its tuning: splashes (droplets thrown up and falling
// back; small and further out when they are the player's own, so they never blot the lens), breath bubbles let out under
// water (a burst that rises and wobbles where it was let out), and motes drifting in the water around the camera while it
// is under. makeWaterFx(scene) -> { splash(pos, size, own), breath(pos, amount), under(on) }. Tuning: FX.
export const FX = {
  splash: { count: 46, size: 0.03, life: 1.0, speed: 2.6, spread: 0.55, gravity: 9.8, color: '#e9f3f1', opacity: 0.85, upward: 1.6 },
  own: { size: 0.012, count: 0.5, speed: 0.6 },   // the player's own splashes: smaller drops, fewer, lower
  breath: { kind: 'burst', count: 18, size: 0.011, life: 2.2, speed: 0.18, spread: 0.4, gravity: -1.1, color: '#dcefee', opacity: 0.6, wobble: 1.2, growth: 1.4, upward: 1 },
  motes: { count: 420, size: 0.011, speed: 0.04, extent: 9, color: '#9fbf9a', opacity: 0.45, wind: 0.05, wobble: 0.4 },
};

export function makeWaterFx(scene) {
  const W = scene.world;
  const motes = W.create({ particles: { kind: 'area', ...FX.motes, enabled: false } });
  let seed = 1;
  return {
    /** Droplets thrown up where something hits the water; size 0..1 scales count and height; own: the player's (near the eye). */
    splash(pos, size = 0.5, own = false) {
      const s = FX.splash, o = own ? FX.own : { size: s.size, count: 1, speed: 1 };
      W.create({ particles: { kind: 'burst', position: [pos[0], pos[1] + 0.02, pos[2]], ...s, size: o.size, count: Math.round(s.count * (0.3 + size) * o.count), speed: s.speed * (0.5 + size) * o.speed, seed: seed++ } });
    },
    /** A breath let out under water: bubbles that rise from `pos` and stay where they were let out. */
    breath(pos, amount = 1) { W.create({ particles: { position: pos.slice(), ...FX.breath, count: Math.round(FX.breath.count * amount), spread: FX.breath.spread * Math.sqrt(amount), seed: seed++ } }); },
    under(on) { W.get(motes, 'particles').enabled = on; },
  };
}
