const lin = (hex) => {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); });
};
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);

const NEEDLE_DEEP = lin('#1d4434');
const NEEDLE_MID = lin('#346c4c');
const NEEDLE_TEAL = lin('#285c50');
const NEEDLE_TIP = lin('#78a666');
const INNER = lin('#12291f');
const BARK = lin('#3b2a1f');

function plate(kit, { width, length, thick, pitch, yaw, roll, at, root, tip, rootShade, flick = 0, split = 0.62 }) {
  if (split >= 1) {
    return kit.box(width, thick, length).translate(0, 0, length / 2)
      .colorize((p) => { const t = Math.min(1, Math.max(0, p[2] / length)); const c = mix(root, tip, t); const s = rootShade + (1 - rootShade) * t; return [c[0] * s, c[1] * s, c[2] * s, 0]; })
      .rotate(0, 0, roll).rotate(pitch, 0, 0).rotate(0, yaw, 0).translate(at[0], at[1], at[2]);
  }
  const tint = (t) => {
    const c = mix(root, tip, Math.pow(Math.min(1, Math.max(0, t)), 1.5));
    const s = rootShade + (1 - rootShade) * Math.min(1, t * 2.2);
    return [c[0] * s, c[1] * s, c[2] * s, 0];
  };
  const l1 = length * split, l2 = length - l1 + thick;
  const upper = kit.box(width, thick, l1).translate(0, 0, l1 / 2).deform(([x, y, z]) => [x * (0.28 + 0.72 * Math.min(1, z / l1)), y, z]).colorize((p) => tint((p[2] / l1) * split));
  const lower = kit.box(width * 0.97, thick, l2).translate(0, 0, l2 / 2).colorize((p) => tint(split + (p[2] / l2) * (1 - split)))
    .rotate(-flick, 0, 0).translate(0, 0, l1 - thick);
  return upper.merge(lower).rotate(0, 0, roll).rotate(pitch, 0, 0).rotate(0, yaw, 0).translate(at[0], at[1], at[2]);
}

function wedge(kit, R, h, top, a0, a1) {
  const m = new kit.Mesh(), n = Math.max(2, Math.ceil((a1 - a0) / 20)), ring = (y, r) => Array.from({ length: n + 1 }, (_, i) => { const a = (a0 + ((a1 - a0) * i) / n) * Math.PI / 180; return m.addVertex([Math.sin(a) * r, y, Math.cos(a) * r]); });
  const lo = ring(0, R), hi = ring(h, top);
  for (let i = 0; i < n; i++) m.addQuad(lo[i], lo[i + 1], hi[i + 1], hi[i]);
  return m.computeNormals({ flat: true });
}

export function pineSkirt({ seed = 1, height = 6.5, width = 1, jitter = 1, tiers } = {}, kit) {
  const r = kit.noise.rng(seed), H = height, base = H * 0.21 * width, low = 0.4 + r.range(0, 0.2);
  const count = tiers ?? Math.max(5, Math.round(H * 1.15 + r.range(-0.5, 0.5)));
  r.range(-1, 1); r.range(-1, 1); r.range(0, 1);
  const R = (base + 0.34) * (1 + r.range(-0.07, 0.07) * jitter), droop = (50 + r.range(-3, 3) * jitter) * Math.PI / 180, drop = R * Math.tan(droop);
  return { R, y: low + drop, drop, low, count };
}

export function build({ seed = 1, height = 6.5, width = 1, jitter = 1, tiers, part = 'all' } = {}, kit) {
  const r = kit.noise.rng(seed);
  const sector = Array.isArray(part) ? part : null, keep = (i, yaw) => (i > 0 ? !sector : sector ? (((yaw % 360) + 360) % 360 >= sector[0] && ((yaw % 360) + 360) % 360 < sector[1]) : part !== 'crown');
  const H = height;
  const base = H * 0.21 * width;
  const skirt = 0.4 + r.range(0, 0.2);
  const count = tiers ?? Math.max(5, Math.round(H * 1.15 + r.range(-0.5, 0.5)));
  const lean = [r.range(-1, 1) * 0.025 * jitter * H, r.range(-1, 1) * 0.025 * jitter * H];
  const crownTint = mix(NEEDLE_MID, NEEDLE_TEAL, r.range(0, 1));

  const needles = [];
  const fill = [];
  const tiersShape = Array.from({ length: count }, (_, i) => {
    const u = i / (count - 1);
    const R = (base * Math.pow(1 - u, 1.05) + 0.24 + 0.1 * (1 - u)) * (1 + r.range(-0.07, 0.07) * jitter);
    const droop = (50 + u * 12 + r.range(-3, 3) * jitter) * Math.PI / 180;
    return { u, R, droop };
  });
  const firstY = skirt + tiersShape[0].R * Math.tan(tiersShape[0].droop);
  const lastY = H;
  const drops = tiersShape.map((t) => t.R * Math.tan(t.droop));
  const weightSum = drops.slice(1).reduce((x, y) => x + y, 0);
  const attachAt = [firstY];
  for (let i = 1; i < count; i++) attachAt.push(attachAt[i - 1] + (lastY - firstY) * drops[i] / weightSum);
  const coneFrom = tiersShape.findIndex((t) => t.u > 0.8);
  for (let i = 0; i < count; i++) {
    const { u, R, droop } = tiersShape[i];
    if (i >= coneFrom) break;
    const attachY = attachAt[i] + (i > 0 && i < count - 1 ? r.range(-0.05, 0.05) * jitter : 0);
    const k = attachY / H;
    const off = [lean[0] * k * k, lean[1] * k * k];
    const inset = 0.06 + R * 0.04;
    const len0 = R / Math.sin(Math.PI / 2 - droop);
    const plateW = u > 0.8 ? 0.3 + R * 0.2 : Math.min(1.15, 0.36 + R * 0.34);
    const n = Math.max(6, Math.round((2 * Math.PI * R) / (plateW * 0.8)));
    const turn = r.range(0, 360);
    const tierTip = mix(NEEDLE_TIP, crownTint, 0.2 + 0.3 * (1 - u));
    const droopDeg = droop * 180 / Math.PI;
    for (let layer = 0; layer < 1; layer++) {
      const nl = layer === 0 ? n : Math.max(4, Math.round(n * 0.75));
      for (let j = 0; j < nl; j++) {
        const yaw = turn + ((j + (layer ? 0.5 : 0) + r.range(-0.2, 0.2) * jitter) / nl) * 360;
        const ragged = r.range(0, 1) < 0.3 ? r.range(-0.3, -0.12) : r.range(-0.1, 0.1);
        const len = len0 * (layer ? 0.86 : 1) * (1 + ragged * jitter);
        const pitch = droopDeg + (layer ? 5 : 0) + r.range(-1.5, 1.5) * jitter;
        const root = mix(NEEDLE_DEEP, crownTint, r.range(0.25, 0.9));
        const tip = mix(root, tierTip, layer ? 0.3 : r.range(0.5, 0.9));
        const made = plate(kit, {
          width: plateW * r.range(0.85, 1.12), length: len, thick: 0.03, pitch, yaw, roll: r.range(-5, 5) * jitter,
          at: [off[0] + Math.sin(yaw * Math.PI / 180) * inset, attachY + r.range(-0.05, 0.03) - (layer ? 0.05 : 0), off[1] + Math.cos(yaw * Math.PI / 180) * inset],
          root, tip, rootShade: i === count - 1 ? 0.9 : 0.5, flick: u > 0.7 ? 0 : (layer ? 6 : r.range(11, 16)) * (1 - u * 0.4), split: r.range(0.55, 0.7),
        });
        if (keep(i, yaw)) needles.push(made);
      }
    }
    const drop = R * Math.tan(droop);
    if (i < count - 1 && keep(i, null) && !(i === 0 && sector)) fill.push(kit.cylinder(R * 0.72, drop * 0.85, { radiusTop: 0.04, segments: 9 }).translate(off[0], attachY - drop * 0.85, off[1]));
    if (i === 0 && sector) fill.push(wedge(kit, R * 0.72, drop * 0.85, 0.04, sector[0], sector[1]).translate(off[0], attachY - drop * 0.85, off[1]));

  }

  const top = tiersShape[coneFrom];
  const prev = tiersShape[coneFrom - 1];
  const coneBase = attachAt[coneFrom - 1] - prev.R * Math.tan(prev.droop) * 0.35;
  const coneH = H + 0.15 - coneBase;
  const coneR = prev.R * 0.62;
  const cr = kit.noise.rng(seed * 71 + 5);
  const jag = Array.from({ length: 7 * 4 }, () => [cr.range(0.82, 1.14), cr.range(-0.05, 0.05)]);
  const tipLean = [cr.range(-0.08, 0.08), cr.range(-0.08, 0.08)];
  const cone = kit.cylinder(coneR, coneH, { radiusTop: 0.015, segments: 7, heightSegments: 3 })
    .deform(([x, y, z]) => {
      const t = y / coneH, ring = Math.min(3, Math.round(t * 3)), ang = Math.round(((Math.atan2(z, x) / (Math.PI * 2)) * 7 + 7)) % 7;
      const [k, dy] = t > 0.99 ? [1, 0] : jag[ring * 7 + ang];
      const bulge = (1 + 0.06 * Math.sin(Math.PI * t)) * k;
      return [x * bulge + tipLean[0] * t * t, y + dy * coneH * (t > 0.01 && t < 0.99 ? 1 : 0), z * bulge + tipLean[1] * t * t];
    })
    .translate(lean[0], coneBase, lean[1])
    .computeNormals({ flat: true })
    .colorize((p) => { const t = Math.min(1, Math.max(0, (p[1] - coneBase) / coneH)); const c = mix(mix(NEEDLE_DEEP, crownTint, 0.6), mix(crownTint, NEEDLE_TIP, 0.55), t); return [c[0], c[1], c[2], 0]; });
  if (!sector) needles.push(cone);
  for (let j = 0; j < 3; j++) {
    const yaw = cr.range(0, 360) + j * 120;
    const tip = plate(kit, {
      width: coneR * cr.range(0.9, 1.3), length: coneR * cr.range(1.4, 1.9), thick: 0.03, pitch: cr.range(55, 68), yaw, roll: cr.range(-6, 6),
      at: [lean[0], coneBase + coneH * cr.range(0.08, 0.22), lean[1]], root: mix(NEEDLE_DEEP, crownTint, 0.6), tip: mix(crownTint, NEEDLE_TIP, 0.5), rootShade: 0.8, split: 1,
    });
    if (!sector) needles.push(tip);
  }
  const crown = kit.Mesh.merge(...needles);
  const inner = kit.Mesh.merge(...fill).colorize(() => [...INNER, 0]);
  const trunk = kit.cylinder(0.11 + H * 0.012, H * 0.8, { radiusTop: 0.05, segments: 7 })
    .merge(kit.cylinder(0.24 + H * 0.012, 0.32, { radiusTop: 0.1 + H * 0.012, segments: 7 }).translate(0, -0.06, 0))
    .colorize((p) => { const s = 0.75 + 0.25 * Math.min(1, p[1] / 0.6); return [BARK[0] * s, BARK[1] * s, BARK[2] * s, 0]; });

  if (sector) {
    return {
      parts: [
        ...(needles.length ? [{ name: 'needles', mesh: kit.Mesh.merge(...needles).named('needles'), material: { name: 'pine needles', color: '#ffffff', roughness: 0.85, specular: 0.35 } }] : []),
        { name: 'crown core', mesh: inner.named('crown core'), material: { name: 'pine core', color: '#ffffff', roughness: 0.95, doubleSided: true } },
      ],
    };
  }
  return {
    parts: [
      { name: 'needles', mesh: crown.named('needles'), material: { name: 'pine needles', color: '#ffffff', roughness: 0.85, specular: 0.35 } },
      { name: 'crown core', mesh: inner.named('crown core'), material: { name: 'pine core', color: '#ffffff', roughness: 0.95 } },
      { name: 'trunk', mesh: trunk.named('trunk'), material: { name: 'pine bark', color: '#ffffff', roughness: 0.95 } },
    ],
    collider: { type: 'cylinder', radius: tiersShape[0].R * 0.7, height: H * 0.8 },
  };
}
