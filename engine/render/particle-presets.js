// Ready-made particle settings. Games use them as a base and override any field:
// scene.particles('smoke', { position: [x, y, z], count: 60 }) or world.create({ particles: { ...PARTICLES.snow, count: 4000 } }).
export const PARTICLES = {
  snow: { kind: 'area', count: 3000, size: 0.035, speed: 0.9, extent: 28, color: '#ffffff', opacity: 0.9, wind: 0.6, wobble: 0.6 },
  rain: { kind: 'area', count: 4000, size: 0.012, speed: 9, extent: 24, color: '#b8c4cc', opacity: 0.45, wind: 0.3, stretch: 18 },
  dust: { kind: 'area', count: 600, size: 0.02, speed: 0.05, extent: 16, color: '#e8dcc0', opacity: 0.35, wind: 0.2, wobble: 0.8 },
  fireflies: { kind: 'area', count: 120, size: 0.03, speed: 0.02, extent: 30, color: '#d8ff7a', opacity: 0.9, emissive: 1, wobble: 1.5 },
  smoke: { kind: 'column', count: 70, size: 0.35, life: 9, speed: 0.6, spread: 0.6, color: '#8a8a88', opacity: 0.35, wind: 0.8, growth: 4, wobble: 0.4 },
  steam: { kind: 'column', count: 40, size: 0.18, life: 3, speed: 0.5, spread: 0.2, color: '#f0f0f0', opacity: 0.25, wind: 0.5, growth: 3 },
  fire: { kind: 'column', count: 60, size: 0.16, life: 0.9, speed: 1.1, spread: 0.12, color: '#ff8a2a', opacity: 0.9, emissive: 1, growth: 0.3, wobble: 0.15 },
  chips: { kind: 'burst', count: 24, size: 0.035, life: 0.9, speed: 3.5, gravity: 9.8, color: '#c8a070', opacity: 1, upward: 1.5 },
  sparks: { kind: 'burst', count: 40, size: 0.02, life: 0.7, speed: 4, gravity: 6, color: '#ffb040', opacity: 1, emissive: 1, upward: 2 },
  splash: { kind: 'burst', count: 30, size: 0.05, life: 0.8, speed: 2.5, gravity: 9.8, color: '#d8eef2', opacity: 0.7, upward: 3 },
  leaves: { kind: 'area', count: 200, size: 0.06, speed: 0.5, extent: 26, color: '#b8862e', opacity: 0.95, wind: 1, wobble: 2 },
};
