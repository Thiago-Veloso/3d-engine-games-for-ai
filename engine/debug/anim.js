import { PS } from '../animation/skeleton.js';
import { matrixOf } from '../render/batching.js';
import { m4 } from '../core/math.js';

const COLORS = ['#ff6b6b', '#4dabf7', '#ffd43b', '#69db7c', '#da77f2', '#ff922b', '#38d9a9', '#f783ac', '#a9e34b', '#74c0fc'];
const PAST = [255, 120, 60], NEXT = [70, 170, 255];

function pickAnimator(e, entity) {
  const list = [...(e.skeletal?.list.values() || [])];
  if (!list.length) throw new Error('anim review: no skeletal character in the scene');
  if (entity === undefined || entity === null || entity === '') return list[0];
  if (typeof entity === 'number' || /^\d+$/.test(String(entity))) { const a = e.skeletal.list.get(Number(entity)); if (a) return a; }
  const a = list.find((x) => e.world.get(x.entity, 'name') === entity) || list.find((x) => String(e.world.get(x.entity, 'name') || '').includes(entity));
  if (!a) throw new Error(`anim review: no character "${entity}" (characters: ${list.map((x) => `${x.entity} ${e.world.get(x.entity, 'name') || ''}`).join(', ')})`);
  return a;
}

function topOf(s, re) {
  const out = [];
  for (let j = 0; j < s.count; j++) { const p = s.parents[j]; if (re.test(s.names[j]) && !(p >= 0 && re.test(s.names[p]))) out.push(j); }
  return out;
}
export function autoJoints(s) {
  const feet = topOf(s, /foot|ankle|paw|hoof/i), hands = topOf(s, /hand|wrist/i), head = topOf(s, /(^|[^a-z])head($|[^a-z])|^head/i).slice(0, 1);
  return { feet, track: [...head, ...hands, ...feet] };
}

function simStep(e, dt) {
  const C = e.clock;
  C.advance(dt);
  e.world.update(dt, e.renderer.time, C);
  if (e.controller && e.player.enabled) e.controller.update(C.dtFor('controller', dt), e.input, e);
}

function worldJoint(a, j, out) {
  const M = a.model, o = j * PS, W = a.toWorld, x = M[o], y = M[o + 1], z = M[o + 2];
  out[0] = W[0] * x + W[4] * y + W[8] * z + W[12]; out[1] = W[1] * x + W[5] * y + W[9] * z + W[13]; out[2] = W[2] * x + W[6] * y + W[10] * z + W[14];
  return out;
}

function run(e, a, { fps, seconds, ids, every = 1, onStep }) {
  const n = Math.round(seconds * fps), dt = 1 / fps, P = [];
  const rec = () => { const f = ids.map((j) => worldJoint(a, j, [0, 0, 0])); P.push(f); };
  e.skeletal.flush(); a.update(0);
  rec(); onStep?.(0);
  for (let i = 1; i <= n; i++) {
    simStep(e, dt);
    if (a.pending || a.acc > 0) { a.update(a.acc || 0); a.acc = 0; }
    if (i % every === 0) rec();
    onStep?.(i);
  }
  return P;
}

function median(xs) { const s = xs.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; }

function viewCamera(kind, box, fw, aspect, custom) {
  if (kind === 'camera') return { custom: true, ...custom };
  const c = [(box[0] + box[3]) / 2, (box[1] + box[4]) / 2, (box[2] + box[5]) / 2];
  const side = [fw[2], 0, -fw[0]], up = [0, 1, 0];
  const dir = kind === 'front' ? [-fw[0], 0, -fw[2]] : kind === 'top' ? [0, -1, 0] : kind === 'back' ? fw : kind === 'left' ? side : [-side[0], 0, -side[2]];
  const D = 40, pos = [c[0] - dir[0] * D, c[1] - dir[1] * D, c[2] - dir[2] * D];
  const yaw = kind === 'top' ? Math.atan2(-fw[0], -fw[2]) : Math.atan2(-dir[0], -dir[2]), pitch = kind === 'top' ? -89.9 : 0;
  const right = kind === 'top' ? [Math.cos(yaw), 0, -Math.sin(yaw)] : [Math.cos(yaw), 0, -Math.sin(yaw)], vup = kind === 'top' ? [-Math.sin(yaw), 0, -Math.cos(yaw)] : up;
  let w = 0, h = 0, d = 0;
  for (let i = 0; i < 8; i++) {
    const p = [i & 1 ? box[3] : box[0], i & 2 ? box[4] : box[1], i & 4 ? box[5] : box[2]], q = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    w = Math.max(w, Math.abs(q[0] * right[0] + q[1] * right[1] + q[2] * right[2])); h = Math.max(h, Math.abs(q[0] * vup[0] + q[1] * vup[1] + q[2] * vup[2]));
    d = Math.max(d, Math.abs(q[0] * dir[0] + q[1] * dir[1] + q[2] * dir[2]));
  }
  return { position: pos, yaw: yaw * 180 / Math.PI, pitch, orthoSize: Math.max(2 * h, 2 * w / aspect) * 1.1 + 0.1, near: Math.max(0.1, D - d - 0.25) };
}

function project(cam, p, W, H) {
  const q = cam.project(p, W / H);
  return q ? [(q[0] * 0.5 + 0.5) * W, (0.5 - q[1] * 0.5) * H] : null;
}

function maskOf(img, bg, near) {
  const n = img.length >> 2, m = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (near && !near[i * 4 + 3]) continue;
    const o = i * 4, r = img[o], g = img[o + 1], b = img[o + 2], R = bg[o], G = bg[o + 1], B = bg[o + 2];
    if (Math.abs(r - R) + Math.abs(g - G) + Math.abs(b - B) >= 10) m[i] = 1;
  }
  return m;
}
function boneMask(a, cam, W, H, px) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true }), s = a.skeleton, p = [], q = [0, 0, 0];
  for (let j = 0; j < s.count; j++) p.push(project(cam, worldJoint(a, j, q), W, H));
  g.strokeStyle = '#fff'; g.lineCap = 'round'; g.lineWidth = Math.max(6, px * 2);
  for (let j = 0; j < s.count; j++) {
    const k = s.parents[j]; if (!p[j]) continue;
    g.beginPath(); g.moveTo(p[j][0], p[j][1]); g.lineTo(k >= 0 && p[k] ? p[k][0] : p[j][0] + 0.01, k >= 0 && p[k] ? p[k][1] : p[j][1]); g.stroke();
  }
  return g.getImageData(0, 0, W, H).data;
}
function ghost(dst, img, mask, tint, alpha) {
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const o = i * 4;
    for (let c = 0; c < 3; c++) { const v = img[o + c] * 0.45 + tint[c] * 0.55; dst[o + c] = dst[o + c] * (1 - alpha) + v * alpha; }
  }
}
function paste(dst, img, mask) { for (let i = 0; i < mask.length; i++) if (mask[i]) { const o = i * 4; dst[o] = img[o]; dst[o + 1] = img[o + 1]; dst[o + 2] = img[o + 2]; } }

export async function animReview(e, api, opts = {}) {
  const { entity, clip, frames = 8, fps = 60, onion = 2, groundSpeed = 0, contactHeight = 0.03, check = true } = opts;
  const views = opts.views || ['side', 'front', 'top'];
  const [cw, ch] = opts.cell || [300, 340];
  const a = pickAnimator(e, entity), s = a.skeleton, w = e.world, tr = w.get(a.entity, 'transform');
  const wasRunning = e.running, wasLod = a.lod; e.running = false; a.lod = false; a.rate = 1;
  if (clip) { a.play(clip, { restart: true, fade: 0 }); if (opts.rootMotion !== undefined) a.rootMotion = opts.rootMotion; }
  const auto = autoJoints(s);
  const feet = opts.feet ? opts.feet.map((n) => s.joint(n)) : auto.feet;
  const track = opts.joints ? opts.joints.map((n) => s.joint(n)) : auto.track.length ? auto.track : Array.from({ length: Math.min(6, s.count) }, (_, i) => s.count - 1 - i);
  const ids = [...new Set([...track, ...feet])];
  const base = a.order[0]?.states.find((x) => x.target > 0);
  const cycle = base ? (base.blend ? base.blend.reduce((m, p) => Math.max(m, p.clip.duration || 0), 0) : base.clip.duration) : 0;
  const seconds = opts.seconds || (cycle > 0.2 ? cycle : 2);
  if (groundSpeed) {
    const fwd = () => { const m = matrixOf(tr); const l = Math.hypot(m[8], m[10]) || 1; return [m[8] / l, 0, m[10] / l]; };
    e.world.addSystem((world, dt) => { if (!e.animReviewMove) return; const f = fwd(); tr.position = [tr.position[0] + f[0] * groundSpeed * dt, tr.position[1], tr.position[2] + f[2] * groundSpeed * dt]; }, 49, 'anim review travel');
    e.animReviewMove = true;
  }
  a.update(a.acc || 0); a.acc = 0;
  let snap = null;
  try { snap = e.state.snapshot(); } catch (err) { snap = null; }
  const restore = () => { if (snap) { e.state.restore(snap); e.skeletal.flush(); a.update(0); } };
  const all = Array.from({ length: s.count }, (_, j) => j), box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const n = Math.round(seconds * fps), contactsRec = feet.map(() => []), heights = feet.map(() => []), forward0 = (() => { const m = matrixOf(tr); const l = Math.hypot(m[8], m[10]) || 1; return [m[8] / l, 0, m[10] / l]; })();
  const tmp = [0, 0, 0], lbox = box.slice(), L = [], M0 = matrixOf(tr), start = tr.position.slice();
  let travel = 0, turn = 0;
  const P = run(e, a, { fps, seconds, ids, onStep: () => {
    const Mi = matrixOf(tr), inv = m4.invert(Mi);
    travel = Math.max(travel, Math.hypot(tr.position[0] - start[0], tr.position[2] - start[2]));
    turn = Math.max(turn, Math.abs(Math.acos(Math.max(-1, Math.min(1, (Mi[8] * M0[8] + Mi[10] * M0[10]) / ((Math.hypot(Mi[8], Mi[10]) * Math.hypot(M0[8], M0[10])) || 1))))));
    L.push(ids.map((j) => m4.point(inv, worldJoint(a, j, [0, 0, 0]))));
    for (const j of all) {
      worldJoint(a, j, tmp); const l = m4.point(inv, tmp);
      for (let c = 0; c < 3; c++) { box[c] = Math.min(box[c], tmp[c]); box[c + 3] = Math.max(box[c + 3], tmp[c]); lbox[c] = Math.min(lbox[c], l[c]); lbox[c + 3] = Math.max(lbox[c + 3], l[c]); }
    }
    feet.forEach((f, k) => { contactsRec[k].push(a.contact(f)); worldJoint(a, f, tmp); const fl = e.player.groundAt(tmp[0], tmp[2], tmp[1] + 0.6); heights[k].push(tmp[1] - (Number.isFinite(fl) && fl > -1e8 ? fl : a.toWorld[13])); });
  } });
  const pad = Math.max(0.15, a.bounds.radius * 0.3);
  for (let c = 0; c < 3; c++) { box[c] -= pad; box[c + 3] += pad; }
  box[1] = Math.min(box[1], a.toWorld[13] - 0.02);
  const sc0 = Math.hypot(M0[0], M0[1], M0[2]) || 1;
  for (let c = 0; c < 3; c++) { lbox[c] -= pad / sc0; lbox[c + 3] += pad / sc0; }
  lbox[1] = Math.min(lbox[1], -0.02 / sc0);
  const follow = opts.follow ?? (travel > Math.max(1, (box[4] - box[1]) * 0.8) || turn > 0.6);
  const Q = follow ? L.map((f) => f.map((p) => m4.point(M0, p))) : P;

  const footReport = {}, contactMask = feet.map((f, k) => {
    const rec = contactsRec[k], fromClip = rec.some((v) => v !== null), lo = Math.min(...heights[k]);
    const on = rec.map((v, i) => (fromClip ? (v ?? 0) >= 0.5 : heights[k][i] <= lo + contactHeight));
    return { on, source: fromClip ? 'clip' : 'detected' };
  });
  const fi = (j) => ids.indexOf(j);
  feet.forEach((f, k) => {
    const on = contactMask[k].on, list = [], col = fi(f);
    let i = 0;
    while (i <= n) {
      if (!on[i]) { i++; continue; }
      let j = i; while (j + 1 <= n && on[j + 1]) j++;
      const p0 = P[i][col]; let max = 0, end = 0;
      for (let q = i; q <= j; q++) { const d = Math.hypot(P[q][col][0] - p0[0], P[q][col][2] - p0[2]); max = Math.max(max, d); if (q === j) end = d; }
      list.push({ from: +(i / fps).toFixed(3), to: +(j / fps).toFixed(3), slideCm: +(max * 100).toFixed(1), endCm: +(end * 100).toFixed(1) });
      i = j + 1;
    }
    contactMask[k].list = list;
    footReport[s.names[f]] = { source: contactMask[k].source, contacts: list.length, slideMaxCm: list.length ? Math.max(...list.map((x) => x.slideCm)) : null, slideMeanCm: list.length ? +(list.reduce((m, x) => m + x.slideCm, 0) / list.length).toFixed(1) : null, list };
  });
  const speeds = ids.map((j, k) => P.map((f, i) => (i ? Math.hypot(f[k][0] - P[i - 1][k][0], f[k][1] - P[i - 1][k][1], f[k][2] - P[i - 1][k][2]) * fps : 0)));
  const pops = [];
  ids.forEach((j, k) => {
    const sp = speeds[k];
    for (let i = 2; i < sp.length - 1; i++) {
      const nb = Math.max(sp[i - 1], sp[i + 1]);
      if (sp[i] > 2.5 * nb + 0.1 && sp[i] - nb > 0.4) pops.push({ joint: s.names[j], time: +(i / fps).toFixed(3), speed: +sp[i].toFixed(2), neighbours: +nb.toFixed(2) });
    }
  });

  let consistency = null;
  if (check && snap) {
    const at = (rate) => { restore(); const every = rate / 6; const R = run(e, a, { fps: rate, seconds, ids, every }); return R; };
    const A = at(30), B = at(144), m = Math.min(A.length, B.length);
    let max = 0, sum = 0, cnt = 0, worst = null;
    const per = ids.map(() => 0);
    for (let i = 0; i < m; i++) for (let k = 0; k < ids.length; k++) {
      const d = Math.hypot(A[i][k][0] - B[i][k][0], A[i][k][1] - B[i][k][1], A[i][k][2] - B[i][k][2]);
      per[k] = Math.max(per[k], d);
      sum += d; cnt++; if (d > max) { max = d; worst = { joint: s.names[ids[k]], time: +(i / 6).toFixed(3) }; }
    }
    consistency = { fps: [30, 144], samples: m, maxCm: +(max * 100).toFixed(2), meanCm: +(sum / Math.max(1, cnt) * 100).toFixed(2), worst, byJointCm: Object.fromEntries(ids.map((j, k) => [s.names[j], +(per[k] * 100).toFixed(2)])) };
  } else if (check) consistency = { skipped: 'the scene could not be snapshotted' };

  const cam = e.camera, saved = { position: cam.position.slice(), yaw: cam.yaw, pitch: cam.pitch, zoom: cam.zoom, projection: cam.projection, orthoSize: cam.orthoSize, near: cam.near, far: cam.far, mode: e.player.mode };
  const prevSize = e.renderer.fixedSize; e.renderer.fixedSize = [cw, ch];
  const frameIdx = Array.from({ length: frames }, (_, k) => Math.min(n, Math.round(k * n / frames)));
  const setView = (v, M) => {
    if (v.custom) { api.setCamera({ position: v.position, target: v.target }); cam.projection = 'perspective'; cam.near = saved.near; return; }
    if (follow) { const m = M || matrixOf(tr), sc = Math.hypot(m[0], m[1], m[2]) || 1; api.setCamera({ position: m4.point(m, v.position.map((x) => x / sc)), yaw: v.yaw + Math.atan2(m[8], m[10]) * 180 / Math.PI, pitch: v.pitch }); }
    else api.setCamera({ position: v.position, yaw: v.yaw, pitch: v.pitch }); cam.projection = 'orthographic'; cam.orthoSize = v.orthoSize; cam.near = v.near; cam.zoom = 1;
  };
  const lb = lbox.map((x) => x * sc0);
  const cams = views.map((k) => ({ kind: k, ...viewCamera(k, follow ? lb : box, follow ? [0, 0, 1] : forward0, cw / ch, { position: opts.cam, target: opts.look }) }));
  const grab = document.createElement('canvas'); grab.width = cw; grab.height = ch;
  const gg = grab.getContext('2d', { willReadFrequently: true });
  const shoot = async (settle) => {
    if (settle) await e.renderer.settleExposure(() => e.render());
    await e.renderer.renderPaced(() => e.render(), Math.max(3, e.renderer.settleFrames()) - 1);
    e.render();
    gg.drawImage(e.canvas, 0, 0, cw, ch);
    return gg.getImageData(0, 0, cw, ch);
  };
  const prevDebug = e.renderer.debug || '';
  const flat = async () => {
    e.renderer.setDebugView('albedo');
    await e.renderer.renderPaced(() => e.render(), 2); e.render();
    gg.drawImage(e.canvas, 0, 0, cw, ch);
    const d = gg.getImageData(0, 0, cw, ch).data;
    e.renderer.setDebugView(prevDebug);
    return d;
  };
  const shots = cams.map(() => ({ frames: [], near: [], flats: [], flatBgs: [], bg: null }));
  if (snap) restore(); else throw new Error('anim review: the scene could not be snapshotted, so the frames cannot be replayed');
  const hide = () => { const p = tr.position.slice(); tr.position = [p[0], p[1] - 1e4, p[2]]; return () => { tr.position = p; }; };
  let fk = 0;
  e.animReviewMove = !!groundSpeed;
  await (async () => {
    e.skeletal.flush(); a.update(0);
    const dt = 1 / fps;
    for (let i = 0; i <= n && fk < frames; i++) {
      if (i > 0) { simStep(e, dt); if (a.pending || a.acc > 0) { a.update(a.acc || 0); a.acc = 0; } }
      if (i !== frameIdx[fk]) continue;
      for (let v = 0; v < cams.length; v++) {
        setView(cams[v]);
        if (fk === 0 || (follow && !cams[v].custom)) {
          const back = hide();
          if (fk === 0) shots[v].bg = await shoot(true);
          shots[v].flatBgs.push(await flat());
          back(); a.update(0); setView(cams[v]);
        } else shots[v].flatBgs.push(shots[v].flatBgs[0]);
        shots[v].frames.push(await shoot(false));
        shots[v].flats.push(await flat());
        shots[v].near.push(boneMask(a, cam, cw, ch, cams[v].custom ? 0.1 * ch : (0.16 / cams[v].orthoSize) * ch));
      }
      fk++;
    }
  })();
  e.animReviewMove = false;
  const cols = frames + 1, labelH = 22, timelineH = 60 + feet.length * 22 + 130;
  const sheet = document.createElement('canvas'); sheet.width = cols * cw; sheet.height = 30 + cams.length * (ch + labelH) + timelineH;
  const g = sheet.getContext('2d'); g.fillStyle = '#121212'; g.fillRect(0, 0, sheet.width, sheet.height);
  g.font = '14px system-ui'; g.fillStyle = '#ddd';
  const nm = w.get(a.entity, 'name') || 'entity ' + a.entity, title = `${nm}${clip ? ' clip ' + (typeof clip === 'string' ? clip : clip.name) : ''}  ${seconds.toFixed(2)} s  ${frames} frames every ${(seconds / frames).toFixed(3)} s  sim ${fps} fps`;
  g.fillText(title, 10, 20);
  const colorOf = (k) => COLORS[k % COLORS.length];
  for (let v = 0; v < cams.length; v++) {
    const y0 = 30 + v * (ch + labelH), sh = shots[v], bg = sh.bg.data, masks = sh.flats.map((f, k) => maskOf(f, sh.flatBgs[k], sh.near[k]));
    setView(cams[v], M0);
    const ov = new ImageData(new Uint8ClampedArray(bg), cw, ch);
    for (let k = 1; k < sh.frames.length; k++) ghost(ov.data, sh.frames[k].data, masks[k], k % 2 ? PAST : NEXT, 0.28);
    paste(ov.data, sh.frames[0].data, masks[0]);
    g.putImageData(ov, 0, y0 + labelH);
    g.save(); g.beginPath(); g.rect(0, y0 + labelH, cw, ch); g.clip();
    ids.forEach((j, k) => {
      g.strokeStyle = colorOf(k); g.lineWidth = 1.5; g.beginPath(); let started = false;
      for (let i = 0; i <= n; i++) { const q = project(cam, Q[i][k], cw, ch); if (!q) { started = false; continue; } if (!started) { g.moveTo(q[0], y0 + labelH + q[1]); started = true; } else g.lineTo(q[0], y0 + labelH + q[1]); }
      g.stroke();
      for (const i of frameIdx) { const q = project(cam, Q[i][k], cw, ch); if (q) { g.fillStyle = colorOf(k); g.fillRect(q[0] - 2, y0 + labelH + q[1] - 2, 4, 4); } }
    });
    feet.forEach((f, k) => {
      const col = fi(f);
      for (const c of contactMask[k].list) {
        const i0 = Math.round(c.from * fps), i1 = Math.round(c.to * fps), a0 = project(cam, Q[i0][col], cw, ch), a1 = project(cam, Q[i1][col], cw, ch);
        if (!a0 || !a1) continue;
        g.strokeStyle = c.slideCm > 2 ? '#ff3b3b' : '#51cf66'; g.lineWidth = 3; g.beginPath(); g.moveTo(a0[0], y0 + labelH + a0[1]); g.lineTo(a1[0] + 0.01, y0 + labelH + a1[1]); g.stroke();
        g.fillStyle = g.strokeStyle; g.beginPath(); g.arc(a0[0], y0 + labelH + a0[1], 3, 0, 7); g.fill();
      }
    });
    for (const p of pops) {
      const k = ids.indexOf(s.joint(p.joint)), i = Math.round(p.time * fps), q = project(cam, Q[i][k], cw, ch);
      if (q) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(q[0], y0 + labelH + q[1], 7, 0, 7); g.stroke(); }
    }
    g.restore();
    g.fillStyle = '#ddd'; g.fillText(`${cams[v].kind}${cams[v].custom ? '' : follow ? ' (ortho, follows the body)' : ' (ortho)'}: onion + arcs`, 8, y0 + 16);
    for (let k = 0; k < sh.frames.length; k++) {
      const x0 = (k + 1) * cw, cell = new ImageData(new Uint8ClampedArray(sh.frames[k].data), cw, ch);
      for (let o = onion; o >= 1; o--) {
        if (k - o >= 0) ghost(cell.data, sh.frames[k - o].data, masks[k - o], PAST, 0.35 / o);
        if (k + o < sh.frames.length) ghost(cell.data, sh.frames[k + o].data, masks[k + o], NEXT, 0.35 / o);
      }
      paste(cell.data, sh.frames[k].data, masks[k]);
      g.putImageData(cell, x0, y0 + labelH);
      g.fillStyle = '#ddd'; g.fillText(`${(frameIdx[k] / fps).toFixed(3)} s`, x0 + 8, y0 + 16);
    }
  }
  const ty = 30 + cams.length * (ch + labelH) + 10, tx = 120, tw = sheet.width - tx - 20, X = (t) => tx + (t / seconds) * tw;
  g.fillStyle = '#ddd'; g.fillText('timeline', 10, ty + 14);
  g.strokeStyle = '#444'; g.lineWidth = 1;
  for (const i of frameIdx) { g.beginPath(); g.moveTo(X(i / fps), ty); g.lineTo(X(i / fps), sheet.height - 8); g.stroke(); }
  feet.forEach((f, k) => {
    const y = ty + 24 + k * 22, on = contactMask[k].on;
    g.fillStyle = '#ccc'; g.fillText(s.names[f].slice(0, 14), 10, y + 13);
    g.fillStyle = '#2b2b2b'; g.fillRect(tx, y, tw, 16);
    for (const c of contactMask[k].list) {
      g.fillStyle = c.slideCm > 2 ? '#c92a2a' : '#2f9e44'; g.fillRect(X(c.from), y, Math.max(2, X(c.to) - X(c.from)), 16);
      g.fillStyle = '#fff'; g.fillText(`${c.slideCm} cm`, X(c.from) + 4, y + 13);
    }
    if (!on.some(Boolean)) { g.fillStyle = '#888'; g.fillText('no contact', tx + 6, y + 13); }
  });
  const gy = ty + 24 + feet.length * 22 + 8, gh = 100, vmax = Math.max(0.5, ...speeds.flat());
  g.fillStyle = '#1b1b1b'; g.fillRect(tx, gy, tw, gh);
  g.fillStyle = '#ccc'; g.fillText('speed m/s', 10, gy + 14); g.fillText(`max ${vmax.toFixed(1)}`, 10, gy + 32);
  ids.forEach((j, k) => {
    g.strokeStyle = colorOf(k); g.lineWidth = 1.2; g.beginPath();
    speeds[k].forEach((v, i) => { const x = X(i / fps), y = gy + gh - (v / vmax) * (gh - 4); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    g.stroke();
  });
  g.font = '12px system-ui';
  let lx = tx; ids.forEach((j, k) => { g.fillStyle = colorOf(k); const t = s.names[j]; g.fillText(t, lx, gy + gh + 14); lx += g.measureText(t).width + 14; });
  for (const p of pops) { g.fillStyle = '#fff'; g.fillRect(X(p.time) - 1, gy, 2, gh); }
  g.fillStyle = '#ddd'; g.font = '13px system-ui';
  const cons = consistency?.maxCm !== undefined ? `30 vs 144 fps: max ${consistency.maxCm} cm${consistency.worst ? ` (${consistency.worst.joint} at ${consistency.worst.time} s)` : ''}, mean ${consistency.meanCm} cm` : consistency?.skipped || '';
  g.fillText(`pops ${pops.length}   ${cons}`, lx + 20, gy + gh + 14);

  e.renderer.fixedSize = prevSize;
  Object.assign(cam, { position: saved.position, yaw: saved.yaw, pitch: saved.pitch, zoom: saved.zoom, projection: saved.projection, orthoSize: saved.orthoSize, near: saved.near, far: saved.far });
  e.player.mode = saved.mode;
  a.lod = wasLod; e.running = wasRunning;
  return {
    image: sheet.toDataURL('image/png'),
    report: { entity: a.entity, name: nm, clip: clip ? (typeof clip === 'string' ? clip : clip.name) : null, seconds: +seconds.toFixed(3), fps, frames: frameIdx.map((i) => +(i / fps).toFixed(3)),
      tracked: ids.map((j) => s.names[j]), follow, travelM: +travel.toFixed(2), feet: footReport, pops: pops.slice(0, 40), popCount: pops.length, consistency,
      peakSpeed: Object.fromEntries(ids.map((j, k) => [s.names[j], +Math.max(...speeds[k]).toFixed(2)])), views: cams.map((c) => c.kind) },
  };
}
