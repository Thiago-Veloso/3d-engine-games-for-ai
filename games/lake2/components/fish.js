// The lake's fish: each species' look (assets/fish.js), where it lives (water depth at the float), how common it is there,
// its size range and how it fights. rollFish(rng, depth, luck) picks what bites at a spot; luck (0..1) raises the rare
// fish's chance after many catches without it, so a session never drags. weightOf(species, length) in kg.
export const SPECIES = {
  roach: { name: 'Roach', length: [0.12, 0.26], k: 12, depth: [0, 2.2], weight: [1.0, 0.25], fight: 0.3, window: 1.25,
    colors: { back: '#3b4a52', side: '#b9c3c3', belly: '#ecebe2', fin: '#c4503a' }, pattern: 'silver', build: { depth: 0.27, width: 0.11, dorsal: 0.0, tail: 'fork' } },
  perch: { name: 'Perch', length: [0.15, 0.34], k: 13, depth: [0, 3], weight: [1.0, 0.6], fight: 0.45, window: 1.15,
    colors: { back: '#3f4a22', side: '#99a048', belly: '#e9dfbc', fin: '#d0582a', mark: '#2c3416' }, pattern: 'bars', build: { depth: 0.3, width: 0.12, dorsal: 0.05, tail: 'fork' } },
  pike: { name: 'Pike', length: [0.45, 0.85], k: 6.5, depth: [0.3, 2.8], weight: [0.35, 0.15], fight: 0.95, window: 0.95,
    colors: { back: '#2f3c20', side: '#6f7f36', belly: '#e4dfbf', fin: '#8c6a2c', mark: '#2a3618' }, pattern: 'blotch', build: { depth: 0.16, width: 0.09, dorsal: -0.28, tail: 'round' } },
  trout: { name: 'Brown trout', length: [0.24, 0.5], k: 11, depth: [1.2, 5], weight: [0.2, 0.55], fight: 0.75, window: 0.95,
    colors: { back: '#4e4428', side: '#b39a58', belly: '#efe2b4', fin: '#8a6c3c', mark: '#2a2416' }, pattern: 'spots', build: { depth: 0.24, width: 0.12, dorsal: 0.02, tail: 'fork', adipose: true } },
  char: { name: 'Arctic char', length: [0.3, 0.55], k: 11, depth: [3.2, 6], weight: [0, 0.2], fight: 0.8, window: 0.9, rare: true,
    colors: { back: '#33454e', side: '#7f939a', belly: '#e2622a', fin: '#e0582a' }, pattern: 'dots', build: { depth: 0.23, width: 0.12, dorsal: 0.02, tail: 'fork', adipose: true } },
};

/** How common each species is at a water depth: [weight in the shallows, weight in deep water], blended by depth (0..4 m). */
export function rollFish(rng, depth, luck = 0) {
  const t = Math.max(0, Math.min(1, depth / 4)), list = [];
  for (const [id, s] of Object.entries(SPECIES)) {
    if (depth < s.depth[0] || depth > s.depth[1]) continue;
    let w = s.weight[0] + (s.weight[1] - s.weight[0]) * t;
    if (s.rare) w += luck * 0.5 * t;
    if (w > 0) list.push([id, w]);
  }
  let sum = list.reduce((a, [, w]) => a + w, 0), x = rng() * sum, id = list[0][0];
  for (const [k, w] of list) { if ((x -= w) <= 0) { id = k; break; } }
  const s = SPECIES[id], u = Math.pow(rng(), 1.6);                    // most are small, a few big
  const length = +(s.length[0] + (s.length[1] - s.length[0]) * u).toFixed(2);
  return { species: id, name: s.name, length, weight: weightOf(id, length), rare: !!s.rare, fight: s.fight * (0.75 + 0.5 * u), window: s.window };
}

export const weightOf = (id, length) => +(SPECIES[id].k * length ** 3).toFixed(2);
