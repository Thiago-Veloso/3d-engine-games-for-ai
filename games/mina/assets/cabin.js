import { ringCap } from '../shapes/wood.js';
import { lin, mix, mossCover, STONE_LIT, STONE_MID, STONE_SHADE, STONE_MATERIAL, LEAF_MATERIAL } from '../shapes/stone.js';

export const CABIN_STAGES = ['damaged', 'repaired', 'expanded', 'workshop', 'complete'];

const LOG_DARK = lin('#8a5530');
const LOG_LIGHT = lin('#c0814a');
const LOG_FRESH = lin('#c98e52');
const LOG_GREY = lin('#7d6a58');
const PLANK = lin('#8e5f38');
const PLANK_DARK = lin('#5e3d26');
const SHINGLE = lin('#7a5038');
const SHINGLE_DARK = lin('#523528');
const SHINGLE_FRESH = lin('#93603c');
const IRON = lin('#2b2826');
const MORTAR = lin('#4c4a44');
const SOOT = lin('#121010');
const CLOTH = lin('#c9644a');
const CLAY = lin('#b8663c');

const R = 0.14, STEP = 0.25, BASE = 0.06, EXT = 0.26;
const PITCH = 0.78, EAVE_OUT = 0.55, GABLE_OUT = 0.5, DECK = 0.14;

export function cabinFrame({ width = 5.2, depth = 4.4 } = {}) {
  const hx = width / 2 - R, hz = depth / 2 - R;
  const zY = (k) => BASE + R + k * STEP, xY = (k) => BASE + R + STEP / 2 + k * STEP;
  const threshold = xY(0) + R;
  const plate = zY(10);
  const eaveY = plate + R;
  const roofAt = (z) => eaveY + (hz + R - Math.abs(z)) * PITCH;
  return {
    hx, hz, zY, xY, threshold, eaveY, roofAt,
    door: { z: 0.45, half: 0.5, bottom: threshold, top: threshold + 2.0 },
    window: { x: 0.75, half: 0.45, bottom: zY(3) + R, top: zY(7) - R },
    ridge: roofAt(0) + DECK,
    floor: threshold - 0.04,
  };
}

export function cabinProps({ stage = 0, width = 5.2, depth = 4.4 } = {}) {
  const f = cabinFrame({ width, depth });
  const zF = f.hz + R, out = [];
  if (stage >= 2) out.push({ asset: 'workbench', params: { seed: 3 }, at: [0.9, zF + 1.7], yaw: 0 });
  if (stage >= 3) out.push({ asset: 'anvil', params: { seed: 4 }, at: [2.35, zF + 1.75], yaw: 20 });
  if (stage >= 4) {
    const wz = f.hz + 2.3 + R + 0.2, wx = (-f.hx - 0.35) / 2;
    out.push({ asset: 'flowers', params: { seed: 61, kind: 'yellow', spread: 0.14 }, at: [wx - 0.2, wz], y: cabinFrame().window.bottom - 0.12 });
    out.push({ asset: 'flowers', params: { seed: 62, kind: 'white', spread: 0.14 }, at: [wx + 0.2, wz], y: cabinFrame().window.bottom - 0.12 });
    out.push({ asset: 'flowers', params: { seed: 63, kind: 'lavender', spread: 0.12 }, at: [f.hx + R + 1.75, f.door.z + 1.5], y: 0.2 });
    out.push({ asset: 'flowers', params: { seed: 64, kind: 'blue', spread: 0.12 }, at: [f.hx + R + 1.75, f.door.z - 1.5], y: 0.2 });
    out.push({ asset: 'flowers', params: { seed: 65, kind: 'white', spread: 0.25 }, at: [-f.hx + 0.6, f.hz + 2.3 + R + 0.55], y: 0.2 });
  }
  return out;
}

export async function build({ seed = 1, stage = 0, width = 5.2, depth = 4.4 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const f = cabinFrame({ width, depth });
  const { hx, hz, zY, xY, door, window: win } = f;
  const damaged = stage === 0;
  const N = kit.noise;
  const logs = [], ends = [], timber = [], stones = [], iron = [], roof = [], glass = [], glow = [], cloth = [], debris = [];
  const tint = (m, c) => m.colorize(() => [c[0], c[1], c[2], 0]);
  const vary = (c, a) => c.map((x) => x * a);

  const logTone = (fresh) => {
    const t = r.range(0, 1);
    if (fresh) return mix(LOG_FRESH, LOG_LIGHT, 0.3 + t * 0.4);
    return mix(mix(LOG_DARK, LOG_LIGHT, 0.25 + t * 0.6), LOG_GREY, damaged ? 0.25 : 0.08);
  };
  const addLog = (axis, a, b, y, c, { fresh = false, radius = R, sag = 0 } = {}) => {
    const L = b - a;
    if (L < 0.12) return;
    const s = r.int(0, 1e6), rr = radius * r.range(0.93, 1.05), spin = r.range(0, 51);
    const tone = logTone(fresh);
    const sides = 7;
    const side = kit.cylinder(rr, L, { segments: sides, caps: false, heightSegments: 2 });
    side.colorize((p, n) => {
      const v = N.noise3(p[0] * 9 + s, p[1] * 2.5, p[2] * 9) * 0.5 + 0.5;
      const c2 = vary(tone, 0.82 + v * 0.26);
      return [c2[0], c2[1], c2[2], 0];
    });
    const cap0 = ringCap(kit, rr, 0, { rings: 2, sides, seed: s, up: -1 }).mesh;
    const cap1 = ringCap(kit, rr, L, { rings: 2, sides, seed: s + 1 }).mesh;
    const place = (m) => {
      m.translate(0, -L / 2, 0).rotate(0, spin, 0);
      if (sag) m.deform(([x, y, z]) => [x, y, z - sag * (1 - Math.pow((2 * y) / L, 2))]);
      return axis === 'x' ? m.rotate(0, 0, 90).translate((a + b) / 2, y, c) : m.rotate(90, 0, 0).translate(c, y, (a + b) / 2);
    };
    logs.push(place(side).computeNormals({ flat: true }));
    ends.push(place(kit.Mesh.merge(cap0, cap1)).computeNormals({ flat: true }));
  };
  const box = (w, h, d, c, v = 1) => tint(kit.box(w, h, d), vary(c, v));
  const beam = (A, B, radius, c) => kit.sweep([A, B], { profile: radius, segments: 7, caps: true }).computeNormals({ flat: true }).colorize(() => [c[0], c[1], c[2], 0]);
  const board = (A, B, w, t, c) => kit.sweep([A, B], { profile: [[-w / 2, -t / 2], [w / 2, -t / 2], [w / 2, t / 2], [-w / 2, t / 2]], caps: true }).computeNormals({ flat: true }).colorize(() => [c[0], c[1], c[2], 0]);
  const plankTone = (fresh) => (fresh ? mix(LOG_FRESH, PLANK, 0.35) : mix(PLANK_DARK, PLANK, r.range(0.35, 1)));

  const brokenFront = (k) => damaged && zY(k) > 1.25;
  const frontCut = (k) => -0.15 - (zY(k) - 1.25) * 0.9 + r.range(-0.35, 0.25);
  const brokenLeft = (k) => damaged && xY(k) > 1.45;
  const leftCut = (k) => -0.35 - (xY(k) - 1.45) * 1.1 + r.range(-0.3, 0.3);
  const fresh = (cond) => stage >= 1 && stage <= 3 && cond;

  for (let k = 0; k <= 10; k++) {
    const y = zY(k);
    addLog('x', -hx - EXT, hx + EXT, y, -hz, { fresh: fresh(false) });
    const splitWin = y > win.bottom && y < win.top;
    const front = [[-hx - EXT, hx + EXT]];
    if (splitWin) front.splice(0, 1, [-hx - EXT, win.x - win.half - 0.07], [win.x + win.half + 0.07, hx + EXT]);
    const wasBroken = zY(k) > 1.25;
    for (const [a, b] of front) {
      if (brokenFront(k)) {
        const cut = frontCut(k);
        if (b > cut) addLog('x', Math.max(a, cut), b, y, hz);
      } else addLog('x', a, b, y, hz, { fresh: fresh(wasBroken && a < -0.2) });
    }
  }
  for (let k = 0; k <= 9; k++) {
    const y = xY(k);
    if (brokenLeft(k)) {
      const cut = leftCut(k);
      if (cut > -hz - EXT) addLog('z', -hz - EXT, cut, y, -hx);
    } else addLog('z', -hz - EXT, hz + EXT, y, -hx, { fresh: fresh(xY(k) > 1.45) });
    const inDoor = k >= 1 && y - R < door.top;
    if (inDoor) {
      addLog('z', -hz - EXT, door.z - door.half - 0.08, y, hx);
      addLog('z', door.z + door.half + 0.08, hz + EXT, y, hx);
    } else addLog('z', -hz - EXT, hz + EXT, y, hx);
  }
  for (let k = 10; k < 18; k++) {
    const y = xY(k);
    const half = hz + R - (y + R * 0.6 - f.eaveY) / PITCH;
    if (half < 0.22) break;
    addLog('z', -half, half, y, hx);
    if (!damaged) addLog('z', -half, half, y, -hx, { fresh: fresh(true) });
  }

  const ridgeY = f.roofAt(0) - R * 0.4;
  const purlinZ = (hz + R) * 0.5;
  const purlinY = f.roofAt(purlinZ) - R * 0.6;
  const roofX0 = -hx - R - GABLE_OUT, roofX1 = hx + R + GABLE_OUT;
  const BREAK = 0.9, SAG = 0.95;
  const sagK = (x) => Math.max(0, Math.min(1, (roofX1 - 0.25 - x) / (roofX1 - 0.25 - BREAK)));
  if (damaged) {
    const grey = vary(LOG_GREY, 1.05);
    debris.push(beam([roofX1, ridgeY, 0], [BREAK, ridgeY - SAG, 0], R * 1.1, grey));
    debris.push(beam([BREAK - 0.05, ridgeY - SAG - 0.1, 0.08], [-2.1, f.floor + R, 0.8], R * 1.05, grey));
    debris.push(beam([roofX1, purlinY, -purlinZ], [-1.25, purlinY - SAG * 0.55, -purlinZ], R, vary(LOG_GREY, 0.95)));
    debris.push(beam([roofX1, purlinY, purlinZ], [1.3, purlinY - SAG * 0.45, purlinZ], R, vary(LOG_GREY, 0.95)));
    debris.push(beam([1.2, purlinY - SAG * 0.5, purlinZ + 0.05], [-0.9, f.floor + R, purlinZ - 0.4], R * 0.9, vary(LOG_GREY, 0.9)));
  } else {
    addLog('x', roofX0, roofX1, ridgeY, 0, { radius: R * 1.1, fresh: fresh(true) });
    for (const s of [-1, 1]) addLog('x', roofX0 + 0.1, roofX1 - 0.1, purlinY, s * purlinZ, { fresh: fresh(s > 0) });
  }

  const slope = Math.atan(PITCH);
  const deg = (slope * 180) / Math.PI;
  const runZ = hz + R + EAVE_OUT;
  const eaveY = f.eaveY - EAVE_OUT * PITCH + DECK;
  const slopeLen = Math.hypot(runZ, f.roofAt(0) + DECK - eaveY) + 0.05;
  const along = (s, d) => [s * (runZ - d * Math.cos(slope)), eaveY + d * Math.sin(slope)];
  const frontEdge = (x, d) => x < (d < 0.95 ? -0.05 : 1.35) + N.noise2(d * 1.3, 3.1) * 0.5;
  const backEdge = (x, d) => x < -1.0 + N.noise2(d * 1.1, 7.7) * 0.5;
  const holeFront = (x, d) => damaged && frontEdge(x, d);
  const holeBack = (x, d) => damaged && backEdge(x, d);
  const wasHole = (s, x, d) => (s > 0 ? frontEdge(x, d) : backEdge(x, d));
  const drop = (x, d) => (damaged ? SAG * Math.pow(Math.max(0, d) / slopeLen, 1.4) * sagK(x) : 0);
  const chimney = { x: -1.1, z: -hz + 0.55, w: 0.92, d: 0.72 };
  const roofSides = stage >= 0 ? [1, -1] : [];
  for (const s of roofSides) {
    const boards = Math.ceil((roofX1 - roofX0) / 0.32);
    for (let i = 0; i < boards; i++) {
      const x = roofX0 + (i + 0.5) * ((roofX1 - roofX0) / boards);
      const hole = s > 0 ? holeFront(x, slopeLen * 0.6) : holeBack(x, slopeLen * 0.6);
      if (hole && !(damaged && s > 0 && x > -0.2 && x < 1.0 && i % 2 === 0)) continue;
      const [z, y] = along(s, slopeLen / 2);
      const b = box(0.3, 0.045, slopeLen, plankTone(fresh(wasHole(s, x, slopeLen * 0.6))), 0.75);
      if (hole) {
        debris.push(board([x, ridgeY - SAG * sagK(x) - 0.1, 0.15], [x + r.range(-0.4, 0.4), f.floor + 0.05, 1.7 + r.range(-0.3, 0.3)], 0.28, 0.045, plankTone(false)));
      } else if (damaged) {
        const [z0, y0] = along(s, 0.05), [z1, y1] = along(s, slopeLen - 0.05);
        const off = 0.07 * Math.cos(slope);
        roof.push(board([x, y0 - off, z0], [x, y1 - off - drop(x, slopeLen), z1], 0.3, 0.045, vary(plankTone(false), 0.75)));
      } else roof.push(b.rotate(s > 0 ? deg : -deg, 0, 0).translate(x, y - 0.07 * Math.cos(slope), z - s * 0.0));
    }
    const rows = Math.ceil(slopeLen / 0.33);
    for (let row = 0; row < rows; row++) {
      const d = row * 0.33;
      const len = 0.5, th = 0.05;
      let x = roofX0 - (row % 2 ? 0.18 : 0);
      while (x < roofX1) {
        const w = Math.min(r.range(0.36, 0.52), roofX1 - x);
        const cx = x + w / 2;
        x += w;
        if (w < 0.12) continue;
        const dd = Math.min(d + len / 2, slopeLen - len / 2 + 0.06);
        const [z, y] = along(s, dd);
        const nearChimney = s < 0 && Math.abs(cx - chimney.x) < chimney.w / 2 + 0.05 && Math.abs(z - chimney.z) < chimney.d / 2 + 0.1;
        if (nearChimney) continue;
        const hole = s > 0 ? holeFront(cx, dd) : holeBack(cx, dd);
        if (hole) continue;
        if (damaged && r.range(0, 1) < 0.12) continue;
        const isFresh = fresh(wasHole(s, cx, dd)) || (stage >= 1 && stage <= 3 && r.range(0, 1) < 0.05);
        const base = isFresh ? SHINGLE_FRESH : mix(SHINGLE_DARK, SHINGLE, r.range(0.3, 1));
        const sh = box(w * 0.94, th, len, base, r.range(0.88, 1.08));
        const bend = damaged ? (Math.atan2(drop(cx, dd + 0.25) - drop(cx, dd - 0.25), 0.5) * 180) / Math.PI : 0;
        roof.push(sh.rotate((s > 0 ? 1 : -1) * (deg - 5 + bend + r.range(-1.5, 1.5)), r.range(-3, 3), r.range(-2.5, 2.5)).translate(cx, y + 0.025 - drop(cx, dd), z));
      }
    }
  }
  if (!damaged || true) {
    const capBoards = Math.ceil((roofX1 - roofX0) / 0.5);
    for (let i = 0; i < capBoards; i++) {
      const x = roofX0 + (i + 0.5) * ((roofX1 - roofX0) / capBoards);
      if (damaged && x < BREAK + 0.2) continue;
      for (const s of [-1, 1]) {
        const c = mix(SHINGLE_DARK, SHINGLE, r.range(0.2, 0.7));
        roof.push(box(0.5, 0.04, 0.26, c).translate(0, 0, s * 0.11).rotate(s * deg * 0.95, 0, 0).translate(x, f.roofAt(0) + DECK + 0.06 - drop(x, slopeLen), 0));
      }
    }
  }

  const fp = [];
  const stoneTone = () => mix(mix(STONE_SHADE, STONE_MID, r.range(0.2, 1)), STONE_LIT, r.range(0, 0.35));
  const stoneBlock = (w, h, d, x, y, z) => {
    const m = kit.box(w, h, d).rotate(r.range(-3, 3), r.range(-4, 4), r.range(-3, 3)).translate(x, y, z);
    const c = stoneTone();
    fp.push(m.computeNormals({ flat: true }).colorize(() => [c[0], c[1], c[2], 0]));
  };
  const chimneyTop = damaged ? f.ridge + 0.05 : f.ridge + 0.55;
  {
    const { x: cx, z: cz } = chimney;
    let y = f.floor;
    let course = 0;
    while (y < chimneyTop) {
      const low = y < f.floor + 1.3;
      const w = low ? 1.25 : chimney.w, d = low ? 0.72 : chimney.d;
      const h = r.range(0.2, 0.26);
      const czz = low ? cz + (0.72 - chimney.d) / 2 : cz;
      stones.push(tint(kit.box(w - 0.06, h, d - 0.06).translate(cx, y + h / 2, czz), MORTAR));
      for (const face of [0, 1, 2, 3]) {
        const len = face % 2 === 0 ? w : d;
        let t = -len / 2 - (course % 2 ? 0.12 : 0);
        while (t < len / 2 - 0.05) {
          const bw = Math.min(r.range(0.22, 0.36), len / 2 - t);
          const mid = t + bw / 2;
          t += bw + 0.015;
          if (bw < 0.08) continue;
          if (low && face === 0 && Math.abs(mid) < 0.36 && y < f.floor + 0.8) continue;
          const out = 0.03 + r.range(0, 0.025);
          if (face === 0) stoneBlock(bw, h - 0.02, 0.12, cx + mid, y + h / 2, czz + d / 2 - 0.06 + out);
          if (face === 2) stoneBlock(bw, h - 0.02, 0.12, cx + mid, y + h / 2, czz - d / 2 + 0.06 - out);
          if (face === 1) stoneBlock(0.12, h - 0.02, bw, cx + w / 2 - 0.06 + out, y + h / 2, czz + mid);
          if (face === 3) stoneBlock(0.12, h - 0.02, bw, cx - w / 2 + 0.06 - out, y + h / 2, czz + mid);
        }
      }
      y += h;
      course++;
    }
    stones.push(tint(kit.box(0.72, 0.8, 0.34).translate(cx, f.floor + 0.4, cz + 0.36 - 0.17 + 0.02), SOOT));
    stones.push(tint(kit.box(0.4, 0.04, 0.3).translate(cx, y + 0.0, cz), SOOT));
    if (!damaged) stoneBlock(chimney.w + 0.12, 0.08, chimney.d + 0.12, cx, y + 0.04, cz);
    else for (let i = 0; i < 4; i++) stoneBlock(0.26, 0.18, 0.14, cx + r.range(-0.9, 0.6), f.roofAt(-1.0) + DECK + 0.1, r.range(-1.3, -0.7));
    stoneBlock(1.5, 0.08, 0.5, cx, f.floor + 0.02, cz + 0.62);
  }

  const fx = hx + R, fy = f.floor;
  for (let i = 0; i < 4; i++) {
    for (const [px, pz] of [[-hx, -hz], [hx, -hz], [-hx, hz], [hx, hz]]) {
      if (i) break;
      stoneBlock(0.5, 0.22, 0.5, px, BASE - 0.05, pz);
    }
  }
  for (const [x, z] of [[-hx, 0], [hx, -1.2], [0, -hz], [-1.4, hz], [1.6, hz]]) stoneBlock(0.42, 0.2, 0.42, x, BASE - 0.06, z);
  stoneBlock(0.5, 0.3, door.half * 2 + 0.5, fx + 0.3, 0.1, door.z);
  stoneBlock(0.4, 0.12, 0.6, fx + 0.75, 0.0, door.z + 0.1);

  const planks = Math.floor((2 * hz) / 0.24);
  for (let i = 0; i < planks; i++) {
    const z = -hz + 0.12 + i * ((2 * hz - 0.24) / (planks - 1));
    if (damaged && (i === 5 || i === 9)) continue;
    timber.push(box(2 * hx - 0.02, 0.05, 0.225, plankTone(false), damaged ? 0.7 : 0.95).translate(0, fy - 0.025, z));
  }

  const jamb = (z) => box(0.18, door.top - door.bottom + 0.1, 0.09, PLANK_DARK, 1.1).translate(hx, (door.top + door.bottom) / 2 + 0.03, z);
  timber.push(jamb(door.z - door.half - 0.035), jamb(door.z + door.half + 0.035));
  timber.push(box(0.2, 0.1, door.half * 2 + 0.3, PLANK_DARK, 1.1).translate(hx, door.top + 0.05, door.z));
  timber.push(box(0.26, 0.06, door.half * 2 + 0.1, PLANK_DARK, 0.9).translate(hx + 0.04, door.bottom - 0.03, door.z));
  {
    const dw = door.half * 2 - 0.04, dh = door.top - door.bottom - 0.03;
    const leaf = [], straps = [];
    const n = 5;
    for (let i = 0; i < n; i++) {
      const c = damaged ? mix(LOG_GREY, PLANK, r.range(0.2, 0.6)) : stage >= 4 ? mix(PLANK, LOG_LIGHT, r.range(0.2, 0.5)) : plankTone(stage >= 1);
      const short = damaged && i === n - 1 ? 0.35 : 0;
      leaf.push(box(0.05, dh - short, dw / n - 0.008, c, r.range(0.9, 1.05)).translate(0, (dh - short) / 2, (i + 0.5) * (dw / n)));
    }
    for (const yy of [0.3, dh - 0.3]) leaf.push(box(0.035, 0.12, dw - 0.06, PLANK_DARK, 1.15).translate(0.04, yy, dw / 2));
    const diag = Math.hypot(dh - 0.6, dw - 0.2);
    leaf.push(box(0.035, 0.1, diag, PLANK_DARK, 1.15).rotate(-(Math.atan2(dh - 0.6, dw - 0.2) * 180) / Math.PI, 0, 0).translate(0.04, dh / 2, dw / 2));
    for (const yy of [0.3, dh - 0.3]) straps.push(tint(kit.box(0.015, 0.05, 0.42), IRON).translate(0.065, yy, 0.21));
    straps.push(tint(kit.cylinder(0.04, 0.012, { segments: 6 }).rotate(0, 0, 90), IRON).translate(0.065, dh * 0.5, dw - 0.12));
    const hinge = (m) => {
      if (damaged) return m.translate(0, 0, 0).rotate(9, 0, 0).rotate(0, 68, 0).translate(hx + 0.08, door.bottom + 0.05, door.z - door.half + 0.02);
      return m.translate(hx + 0.02, door.bottom, door.z - door.half + 0.02);
    };
    timber.push(...leaf.map(hinge));
    iron.push(...straps.map(hinge));
  }

  {
    const { x, half, bottom, top } = win;
    const wy = (bottom + top) / 2, wh = top - bottom;
    const fz = hz + R * 0.55;
    const frame = PLANK_DARK;
    timber.push(box(0.09, wh + 0.12, 0.16, frame, 1.1).translate(x - half - 0.02, wy, fz), box(0.09, wh + 0.12, 0.16, frame, 1.1).translate(x + half + 0.02, wy, fz));
    timber.push(box(half * 2 + 0.24, 0.09, 0.16, frame, 1.1).translate(x, top + 0.02, fz), box(half * 2 + 0.34, 0.08, 0.28, frame, 1.0).translate(x, bottom - 0.02, fz + 0.06));
    if (!damaged) {
      timber.push(box(0.05, wh, 0.05, frame, 1.2).translate(x, wy, fz + 0.02), box(half * 2, 0.05, 0.05, frame, 1.2).translate(x, wy, fz + 0.02));
      glass.push(kit.box(half * 2, wh, 0.02).translate(x, wy, fz - 0.01));
      if (stage >= 4) for (const s of [-1, 1]) cloth.push(tint(kit.box(half * 0.6, wh * 0.92, 0.02).translate(x + s * half * 0.62, wy, fz - 0.05), CLOTH));
    }
    const shutter = (s, open) => {
      const sw = half + 0.02, sh = wh + 0.06;
      const parts = [];
      for (let i = 0; i < 3; i++) parts.push(box(sw / 3 - 0.006, sh, 0.035, plankTone(fresh(true)), r.range(0.9, 1.05)).translate(s * (i + 0.5) * (sw / 3), 0, 0));
      for (const yy of [-sh * 0.32, sh * 0.32]) parts.push(box(sw - 0.04, 0.08, 0.03, PLANK_DARK, 1.1).translate(s * sw / 2, yy, 0.03));
      const m = kit.Mesh.merge(...parts);
      return m.rotate(open[0], open[1], open[2]).translate(x + s * (half + 0.08), wy + open[3], fz + 0.11);
    };
    if (damaged) {
      timber.push(shutter(1, [0, 0, -24, -0.16]));
      debris.push(shutter(-1, [-88, 0, 12, 0]).translate(-0.4, -wy + 0.05, 0.9));
    } else timber.push(shutter(-1, [0, 0, 0, 0]), shutter(1, [0, 0, 0, 0]));
  }

  if (damaged) {
    for (const [x, z, a, L, y] of [[-2.4, hz + 0.75, 0.3, 2.0, R], [-1.3, hz + 1.1, -0.25, 1.4, R], [-2.0, hz + 0.95, 0.1, 1.7, R * 3 - 0.02]]) {
      const dx = Math.cos(a) * L / 2, dz = Math.sin(a) * L / 2;
      debris.push(beam([x - dx, y, z - dz], [x + dx, y, z + dz], R * r.range(0.9, 1.05), vary(LOG_GREY, r.range(0.95, 1.15))));
    }
    debris.push(beam([-hx - 1.35, 0.05, 1.25], [-hx - R - 0.02, 1.55, 0.85], R, vary(LOG_GREY, 1.1)));
    for (let i = 0; i < 26; i++) {
      const inside = i < 16;
      const x = inside ? r.range(-hx + 0.4, 1.0) : r.range(-3.6, -0.4);
      const z = inside ? r.range(-0.5, hz - 0.4) : r.range(hz + 0.4, hz + 1.8);
      const y = inside ? fy + 0.02 : 0.03;
      debris.push(box(r.range(0.28, 0.4), 0.035, 0.42, mix(SHINGLE_DARK, SHINGLE, r.range(0.2, 1))).rotate(r.range(-12, 12), r.range(0, 180), r.range(-12, 12)).translate(x, y, z));
    }
  }

  const zF = hz + R, WING = { xa: -hx, xb: -0.35, z1: hz + 2.3 };
  const posts = [];
  const lights = [];
  const orient = (m, tilt, yaw) => m.rotate(tilt, 0, 0).rotate(0, yaw, 0);
  const postAt = (x, z, h) => { timber.push(box(0.17, h + 0.1, 0.17, mix(PLANK_DARK, PLANK, 0.6)).translate(x, (h + 0.1) / 2 - 0.1, z)); posts.push([x, z]); };
  if (stage >= 3) {
    const { xa, xb, z1 } = WING, xm = (xa + xb) / 2;
    const wx = { x: xm, half: 0.36, bottom: zY(3) + R, top: zY(6) - R };
    for (let k = 0; k <= 8; k++) {
      const y = zY(k);
      if (y > wx.bottom && y < wx.top) {
        addLog('x', xa - EXT, wx.x - wx.half - 0.07, y, z1, { fresh: stage === 3 });
        addLog('x', wx.x + wx.half + 0.07, xb + EXT, y, z1, { fresh: stage === 3 });
      } else addLog('x', xa - EXT, xb + EXT, y, z1, { fresh: stage === 3 });
      if (k <= 7) for (const x of [xa, xb]) addLog('z', hz + R, z1 + EXT, xY(k), x, { fresh: stage === 3 });
    }
    const wEave = zY(8) + R, hw = (xb - xa) / 2 + R;
    for (let k = 9; k < 16; k++) {
      const y = zY(k);
      const half = hw - (y + R * 0.6 - wEave) / PITCH;
      if (half < 0.2) break;
      addLog('x', xm - half, xm + half, y, z1, { fresh: stage === 3 });
    }
    const wy = (wx.bottom + wx.top) / 2, wh = wx.top - wx.bottom, fz = z1 + R * 0.55;
    timber.push(box(0.09, wh + 0.12, 0.16, PLANK_DARK, 1.1).translate(wx.x - wx.half - 0.02, wy, fz), box(0.09, wh + 0.12, 0.16, PLANK_DARK, 1.1).translate(wx.x + wx.half + 0.02, wy, fz));
    timber.push(box(wx.half * 2 + 0.24, 0.09, 0.16, PLANK_DARK, 1.1).translate(wx.x, wx.top + 0.02, fz), box(wx.half * 2 + 0.34, 0.08, 0.28, PLANK_DARK).translate(wx.x, wx.bottom - 0.02, fz + 0.06));
    timber.push(box(0.05, wh, 0.05, PLANK_DARK, 1.2).translate(wx.x, wy, fz + 0.02), box(wx.half * 2, 0.05, 0.05, PLANK_DARK, 1.2).translate(wx.x, wy, fz + 0.02));
    glass.push(kit.box(wx.half * 2, wh, 0.02).translate(wx.x, wy, fz - 0.01));
    if (stage >= 4) {
      for (const s of [-1, 1]) cloth.push(tint(kit.box(wx.half * 0.6, wh * 0.92, 0.02).translate(wx.x + s * wx.half * 0.62, wy, fz - 0.05), CLOTH));
      timber.push(box(wx.half * 2 + 0.3, 0.2, 0.26, PLANK).translate(wx.x, wx.bottom - 0.2, z1 + R + 0.2));
      cloth.push(tint(kit.box(wx.half * 2 + 0.24, 0.02, 0.2), lin('#4a3324')).translate(wx.x, wx.bottom - 0.1, z1 + R + 0.2));
    }
    const ridgeTop = wEave + hw * PITCH + DECK;
    const back = hz - 0.9;
    addLog('z', back, z1 + 0.45, ridgeTop - DECK - R * 0.4, xm, { radius: R, fresh: stage === 3 });
    const sl = Math.atan(PITCH), sdeg = (sl * 180) / Math.PI;
    const run = hw + EAVE_OUT * 0.8;
    const eY = wEave - EAVE_OUT * 0.8 * PITCH + DECK;
    const len = Math.hypot(run, ridgeTop - eY) + 0.05;
    for (const t of [-1, 1]) {
      const rows = Math.ceil(len / 0.33);
      for (let row = 0; row < rows; row++) {
        const d = Math.min(row * 0.33 + 0.25, len - 0.2);
        let u = back - (row % 2 ? 0.18 : 0);
        while (u < z1 + 0.5) {
          const w = Math.min(r.range(0.36, 0.52), z1 + 0.5 - u);
          const cu = u + w / 2;
          u += w;
          if (w < 0.12) continue;
          const x = xm + t * (run - d * Math.cos(sl)), y = eY + d * Math.sin(sl);
          const c = stage === 3 ? mix(SHINGLE_FRESH, SHINGLE, r.range(0.2, 0.6)) : mix(SHINGLE_DARK, SHINGLE, r.range(0.3, 1));
          roof.push(orient(box(w * 0.94, 0.05, 0.5, c, r.range(0.9, 1.08)), sdeg - 5 + r.range(-1.5, 1.5), t * 90).translate(x, y + 0.025, cu));
        }
      }
    }
    for (let u = back; u < z1 + 0.45; u += 0.5) for (const t of [-1, 1]) roof.push(orient(box(0.5, 0.04, 0.26, mix(SHINGLE_DARK, SHINGLE, r.range(0.2, 0.7))).translate(0, 0, 0.11), sdeg * 0.95, t * 90).translate(xm, ridgeTop + 0.06, u + 0.25));
  }
  if (stage >= 2) {
    const x0 = stage >= 3 ? WING.xb + R : -0.75, x1 = hx + R + 0.3, z1 = stage >= 3 ? WING.z1 + R : zF + 2.3;
    const hi = 2.5, lo = 2.1, run = z1 - zF;
    postAt(x1 - 0.12, z1 - 0.1, lo);
    if (stage < 3) postAt(x0 + 0.12, z1 - 0.1, lo);
    timber.push(box(x1 - x0 + 0.1, 0.16, 0.16, PLANK_DARK, 1.1).translate((x0 + x1) / 2, lo + 0.06, z1 - 0.1));
    timber.push(box(x1 - x0, 0.12, 0.12, PLANK_DARK).translate((x0 + x1) / 2, hi - 0.04, zF + 0.06));
    const tilt = (Math.atan2(hi - lo, run) * 180) / Math.PI;
    for (let x = x0 + 0.15; x < x1 + 0.05; x += 0.31) {
      const c = mix(PLANK_DARK, PLANK, r.range(0.4, 1));
      roof.push(orient(box(0.3, 0.045, run + 0.35, mix(c, SHINGLE, 0.3), r.range(0.85, 1.05)), tilt + r.range(-1, 1), 0).translate(x, (hi + lo) / 2 + 0.12, zF + run / 2 + 0.12));
    }
    for (const x of [x0 + 0.2, (x0 + x1) / 2, x1 - 0.2]) timber.push(orient(box(0.08, 0.1, run + 0.25, PLANK_DARK), tilt, 0).translate(x, (hi + lo) / 2 + 0.04, zF + run / 2 + 0.05));
    if (stage >= 3) {
      const bx = 2.2;
      timber.push(box(1.3, 0.6, 0.04, PLANK, 0.9).translate(bx, 1.6, zF + 0.02));
      timber.push(box(0.04, 0.42, 0.03, PLANK_DARK).translate(bx - 0.4, 1.55, zF + 0.06), box(0.035, 0.45, 0.03, PLANK_DARK).translate(bx, 1.55, zF + 0.06));
      iron.push(tint(kit.box(0.16, 0.08, 0.04), IRON).translate(bx - 0.4, 1.78, zF + 0.07), tint(kit.box(0.08, 0.12, 0.04), IRON).translate(bx + 0.03, 1.8, zF + 0.07), tint(kit.box(0.12, 0.5, 0.02), IRON).translate(bx + 0.4, 1.55, zF + 0.06));
    }
    if (stage >= 4) {
      const lx = (x0 + x1) / 2, lz = z1 - 0.1;
      iron.push(tint(kit.box(0.012, 0.25, 0.012), IRON).translate(lx, lo - 0.14, lz), tint(kit.box(0.17, 0.03, 0.17), IRON).translate(lx, lo - 0.55, lz), tint(kit.cylinder(0.13, 0.08, { radiusTop: 0.02, segments: 4 }).rotate(0, 45, 0), IRON).translate(lx, lo - 0.33, lz));
      glow.push(kit.box(0.13, 0.19, 0.13).translate(lx, lo - 0.44, lz));
      lights.push({ position: [lx, lo - 0.45, lz + 0.1], color: '#ffc27a', intensity: 4, range: 5, flicker: 0.08 });
    }
  }
  if (stage >= 4) {
    const px1 = fx + 1.6, pz0 = door.z - 1.35, pz1 = door.z + 1.35, deck = 0.3;
    for (let z = pz0; z < pz1 - 0.05; z += 0.23) timber.push(box(px1 - fx, 0.05, 0.22, mix(PLANK_DARK, PLANK, r.range(0.5, 1))).translate((fx + px1) / 2, deck - 0.025, z + 0.115));
    timber.push(box(px1 - fx, deck - 0.05, 0.1, PLANK_DARK).translate((fx + px1) / 2, (deck - 0.05) / 2, pz0 + 0.05), box(px1 - fx, deck - 0.05, 0.1, PLANK_DARK).translate((fx + px1) / 2, (deck - 0.05) / 2, pz1 - 0.05), box(0.1, deck - 0.05, pz1 - pz0, PLANK_DARK).translate(px1 - 0.05, (deck - 0.05) / 2, (pz0 + pz1) / 2));
    const hi = 2.85, lo = 2.35;
    for (const z of [pz0 + 0.1, pz1 - 0.1]) postAt(px1 - 0.1, z, lo);
    timber.push(box(0.16, 0.16, pz1 - pz0 + 0.3, PLANK_DARK, 1.1).translate(px1 - 0.1, lo + 0.06, (pz0 + pz1) / 2));
    const run = px1 - fx + 0.3, tilt = (Math.atan2(hi - lo, run) * 180) / Math.PI;
    for (let z = pz0 - 0.15; z < pz1 + 0.15; z += 0.31) roof.push(orient(box(0.3, 0.045, run + 0.2, mix(mix(PLANK_DARK, PLANK, r.range(0.4, 1)), SHINGLE, 0.3)), tilt, 90).translate(fx + run / 2 - 0.05, (hi + lo) / 2 + 0.12, z + 0.15));
    timber.push(box(0.36, 0.06, 1.0, PLANK, 1.05).translate(fx + 0.25, deck + 0.42, door.z + 0.98), ...[-0.35, 0.35].map((s) => box(0.3, 0.42, 0.06, PLANK_DARK).translate(fx + 0.25, deck + 0.21, door.z + 0.98 + s)));
    for (const z of [door.z - door.half - 0.35, door.z + door.half + 0.35]) {
      const lx = hx + R + 0.12, ly = door.top - 0.15;
      timber.push(box(0.22, 0.06, 0.06, PLANK_DARK).translate(lx, ly + 0.25, z));
      iron.push(tint(kit.box(0.17, 0.03, 0.17), IRON).translate(lx + 0.1, ly - 0.02, z), tint(kit.cylinder(0.13, 0.08, { radiusTop: 0.02, segments: 4 }).rotate(0, 45, 0), IRON).translate(lx + 0.1, ly + 0.2, z));
      glow.push(kit.box(0.13, 0.19, 0.13).translate(lx + 0.1, ly + 0.095, z));
      lights.push({ position: [lx + 0.2, ly + 0.1, z], color: '#ffc27a', intensity: 3, range: 5, flicker: 0.08 });
    }
    timber.push(box(0.6, 0.025, 0.9, CLOTH, 0.8).translate(fx + 0.4, deck + 0.012, door.z));
    for (let i = 0; i < 6; i++) {
      const sx = px1 + 0.45 + i * 0.62 + r.range(-0.08, 0.08), sz = door.z + Math.sin(i * 0.9) * 0.25;
      const c = stoneTone();
      fp.push(kit.cylinder(r.range(0.24, 0.3), 0.08, { segments: 6 }).rotate(0, r.range(0, 60), 0).translate(sx, -0.03, sz).computeNormals({ flat: true }).colorize(() => [c[0], c[1], c[2], 0]));
    }
    for (const [px, pz] of [[hx + R + 1.75, door.z + 1.5], [hx + R + 1.75, door.z - 1.5]]) {
      const pot = kit.lathe([[0.001, 0], [0.12, 0], [0.16, 0.18], [0.175, 0.2], [0.15, 0.21], [0.001, 0.19]], { segments: 8 }).translate(px, 0, pz);
      cloth.push(pot.computeNormals({ flat: true }).colorize(() => [...CLAY, 0]));
    }
    const dz = 1.15, dx = 1.15, dw = 0.62;
    const dyb = f.roofAt(dz) + DECK, dyt = dyb + 0.62;
    timber.push(box(dw * 2, dyt - dyb + 0.1, 0.1, PLANK, 0.95).translate(dx, (dyb + dyt) / 2 - 0.05, dz));
    for (const s of [-1, 1]) timber.push(box(0.1, dyt - dyb + 0.3, 1.1, PLANK, 0.9).translate(dx + s * dw, (dyb + dyt) / 2 + 0.05, dz - 0.5));
    timber.push(box(0.5, 0.06, 0.08, PLANK_DARK).translate(dx, dyb + 0.12, dz + 0.06), box(0.5, 0.06, 0.08, PLANK_DARK).translate(dx, dyt - 0.08, dz + 0.06));
    glass.push(kit.box(0.42, 0.36, 0.02).translate(dx, (dyb + dyt) / 2 + 0.02, dz + 0.04));
    const dTilt = 40;
    for (const t of [-1, 1]) for (let u = dz + 0.25; u > dz - 1.4; u -= 0.3) roof.push(orient(box(0.32, 0.05, 0.85, mix(SHINGLE_DARK, SHINGLE, r.range(0.3, 1))), dTilt, t * 90).translate(dx + t * (dw * 0.55), dyt + 0.28, u));
    iron.push(tint(kit.box(0.03, 0.7, 0.03), IRON).translate(hx - 0.2, f.ridge + 0.4, 0), tint(kit.box(0.5, 0.025, 0.025), IRON).translate(hx - 0.2, f.ridge + 0.62, 0), tint(kit.extrude([[0, 0], [0.12, 0.1], [0.06, 0.1], [0.06, 0.2], [-0.12, 0.12], [-0.06, 0]], 0.012), IRON).translate(hx - 0.15, f.ridge + 0.64, -0.006));
    const bedX = WING.xa + 0.9, bedZ = WING.z1 + R + 0.55;
    timber.push(box(1.8, 0.22, 0.08, PLANK_DARK).translate(bedX + 0.5, 0.11, bedZ - 0.3), box(1.8, 0.22, 0.08, PLANK_DARK).translate(bedX + 0.5, 0.11, bedZ + 0.3), box(0.08, 0.22, 0.6, PLANK_DARK).translate(bedX - 0.4, 0.11, bedZ), box(0.08, 0.22, 0.6, PLANK_DARK).translate(bedX + 1.4, 0.11, bedZ));
    cloth.push(tint(kit.box(1.72, 0.04, 0.52), lin('#3d2a1c')).translate(bedX + 0.5, 0.18, bedZ));
    const greens = [lin('#4f8a2a'), lin('#6fa832'), lin('#3e7a34')];
    for (let i = 0; i < 9; i++) {
      const c = greens[i % 3];
      cloth.push(kit.icosphere(1, 0).scale(r.range(0.1, 0.14), r.range(0.12, 0.2), r.range(0.1, 0.14)).translate(bedX - 0.25 + (i % 5) * 0.37 + r.range(-0.05, 0.05), 0.26, bedZ + (i < 5 ? -0.12 : 0.13)).computeNormals({ flat: true }).colorize(() => [c[0], c[1], c[2], 0]));
    }
  }

  const shell = kit.Mesh.merge(...logs);
  const parts = [
    { name: 'logs', mesh: shell.named('logs'), material: { name: 'cabin logs', color: '#ffffff', roughness: 0.88 } },
    { name: 'log ends', mesh: kit.Mesh.merge(...ends).named('log ends'), material: { name: 'cut wood', color: '#ffffff', roughness: 0.8 } },
    { name: 'roof', mesh: kit.Mesh.merge(...roof).computeNormals({ flat: true }).named('roof'), material: { name: 'cabin shingles', color: '#ffffff', roughness: 0.9 } },
    { name: 'timber', mesh: kit.Mesh.merge(...timber, ...debris).computeNormals({ flat: true }).named('timber'), material: { name: 'cabin timber', color: '#ffffff', roughness: 0.9 } },
    { name: 'stone', mesh: kit.Mesh.merge(...stones, ...fp).computeNormals({ flat: true }).named('stone'), material: STONE_MATERIAL },
    { name: 'iron', mesh: kit.Mesh.merge(...iron).computeNormals({ flat: true }).named('iron'), material: { name: 'cabin iron', color: '#ffffff', roughness: 0.55, metallic: 0.7 } },
  ];
  if (glass.length) parts.push({ name: 'glass', mesh: kit.Mesh.merge(...glass).named('glass'), material: { name: 'cabin window', color: stage >= 4 ? '#ffd9a0' : '#3a4a52', roughness: 0.15, specular: 0.8, ...(stage >= 4 ? { emissive: '#ffb060', emissiveStrength: 0.6 } : {}) } });
  if (glow.length) parts.push({ name: 'glow', mesh: kit.Mesh.merge(...glow).named('glow'), material: { name: 'lantern glow', color: '#ffd890', emissive: '#ffb860', emissiveStrength: 2.5, roughness: 0.3 } });
  if (cloth.length) parts.push({ name: 'cloth', mesh: kit.Mesh.merge(...cloth).computeNormals({ flat: true }).named('cloth'), material: { name: 'cabin cloth', color: '#ffffff', roughness: 0.95 } });
  const mossMesh = kit.Mesh.merge(...roof);
  const moss = mossCover(kit, mossMesh, seed + 9, { patches: damaged ? 5 : stage >= 4 ? 1 : 2, radius: damaged ? 0.7 : 0.4, leaf: 0.2, density: 0.9, strands: [0, 1], strandLength: 0.6, minY: 2.4 });
  if (moss) parts.push({ name: 'moss', mesh: moss.named('moss'), material: LEAF_MATERIAL });

  const H = 2.9, T = 2 * R + 0.04;
  const collider = [
    { type: 'box', size: [2 * hx + 2 * R, H, T], center: [0, 0, -hz] },
    { type: 'box', size: [2 * hx + 2 * R, damaged ? 1.4 : H, T], center: [0, 0, hz] },
    { type: 'box', size: [T, damaged ? 1.5 : H, 2 * hz], center: [-hx, 0, 0] },
    { type: 'box', size: [T, H, door.z - door.half + hz + R], center: [hx, 0, (-hz - R + door.z - door.half) / 2] },
    { type: 'box', size: [T, H, hz + R - door.z - door.half], center: [hx, 0, (hz + R + door.z + door.half) / 2] },
    { type: 'box', size: [T, H, door.half * 2], center: [hx, 0, door.z], name: 'cabin door' },
  ];
  collider.push({ type: 'box', size: [0.55, 0.25, door.half * 2 + 0.5], center: [fx + 0.3, 0, door.z], name: 'porch step' });
  if (damaged) collider.push({ type: 'box', size: [2 * hx, 1.2, 2 * hz], center: [0, 0, 0], name: 'cabin rubble' });
  for (const [x, z] of posts) collider.push({ type: 'box', size: [0.22, 2.3, 0.22], center: [x, 0, z] });
  if (stage >= 3) {
    const { xa, xb, z1 } = WING;
    collider.push({ type: 'box', size: [xb - xa + 2 * R, H, T], center: [(xa + xb) / 2, 0, z1] });
    for (const x of [xa, xb]) collider.push({ type: 'box', size: [T, H, z1 - hz], center: [x, 0, (z1 + hz) / 2] });
  }
  if (stage >= 4) collider.push({ type: 'box', size: [1.6, 0.3, 2.7], center: [hx + R + 0.8, 0, door.z], name: 'porch' });
  return { parts, collider, lights };
}
