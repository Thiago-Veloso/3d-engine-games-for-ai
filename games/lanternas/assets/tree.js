const TEX = '/games/lanternas/textures/island.js';

function pine(kit, r, height) {
  const trunk = kit.cylinder(0.2, height * 0.45, { radiusTop: 0.08, segments: 7 });
  const crown = new kit.Mesh();
  const tiers = 4;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1), y = height * (0.22 + t * 0.5), rad = height * (0.3 - t * 0.17) * r.range(0.9, 1.1), hh = height * (0.34 - t * 0.06);
    crown.merge(kit.cone(rad, hh, { segments: 7 }).noiseDisplace({ amount: rad * 0.12, frequency: 1.4, seed: r.int(0, 999) })
      .rotate(r.range(-4, 4), r.range(0, 360), r.range(-4, 4)).translate(r.range(-0.08, 0.08), y, r.range(-0.08, 0.08)));
  }
  return { trunk, crown, kind: 'needles' };
}

function broadleaf(kit, r, height) {
  const lean = [r.range(-0.4, 0.4), r.range(-0.4, 0.4)];
  const top = [lean[0], height * 0.55, lean[1]];
  const trunk = kit.sweep([[0, -0.1, 0], [lean[0] * 0.3, height * 0.3, lean[1] * 0.3], top], { profile: 0.2, segments: 7, radius: (s) => 1 - s * 0.55 });
  const crown = new kit.Mesh();
  const blobs = r.int(3, 5);
  for (let i = 0; i < blobs; i++) {
    const a = (i / blobs) * Math.PI * 2 + r.range(0, 1), d = i === 0 ? 0 : height * r.range(0.12, 0.2), s = height * r.range(0.17, 0.24);
    crown.merge(kit.icosphere(1, 1).noiseDisplace({ amount: 0.18, frequency: 1.2, seed: r.int(0, 999) }).scale(s, s * 0.85, s)
      .translate(top[0] + Math.cos(a) * d, height * r.range(0.66, 0.8) + (i === 0 ? height * 0.08 : 0), top[2] + Math.sin(a) * d));
  }
  return { trunk, crown, kind: 'canopy' };
}

export function build({ seed = 1, kind = 'pine', height = 6 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const tex = (name, params) => kit.tex(name, params, { module: TEX, seed: (seed % 4) + 1 });
  const { trunk, crown } = kind === 'pine' ? pine(kit, r, height) : broadleaf(kit, r, height);
  crown.computeNormals({ flat: true }).wind({ from: height * 0.2, to: height, strength: 0.4 });
  trunk.computeNormals({ flat: true }).wind({ from: 0, to: height, strength: 0.2 });
  const leaves = kind === 'pine'
    ? { name: 'pine needles', texture: tex('needles', {}), triplanar: true, scale: 1.4, wind: 1, sheen: 0.2 }
    : { name: 'leaf canopy', texture: tex('canopy', {}), triplanar: true, scale: 1.8, wind: 1, sheen: 0.2 };
  return {
    parts: [
      { name: 'trunk', mesh: trunk, material: { name: 'bark ' + kind, texture: tex('bark', kind === 'pine' ? { color: '#5e4433' } : { color: '#6e5a48', light: '#a08a72' }), scale: 0.9, wind: 1 } },
      { name: 'crown', mesh: crown, material: leaves },
    ],
    collider: { type: 'cylinder', radius: kind === 'pine' ? height * 0.12 : 0.28, height: height * 0.5 },
    compress: true,
  };
}
