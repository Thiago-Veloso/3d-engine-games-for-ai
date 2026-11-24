import { biquad } from './filters.js';

export const SPEED_OF_SOUND = 343;
const HEAD = 0.0875;
const FRONT = 20 * Math.log10(1.05 + 0.95 * Math.cos((90 / 150) * Math.PI));

export function attenuation(d, { refDistance: ref = 2, maxDistance: max = 40, rolloff = 1, model = 'inverse' } = {}) {
  if (d >= max) return 0;
  const x = Math.max(d, ref);
  let g = model === 'linear' ? 1 - (rolloff * (x - ref)) / Math.max(1e-6, max - ref)
    : model === 'exponential' ? Math.pow(x / ref, -rolloff)
    : ref / (ref + rolloff * (x - ref));
  const f0 = max * 0.75;
  if (d > f0) { const u = (d - f0) / (max - f0); g *= 1 - u * u * (3 - 2 * u); }
  return Math.max(0, g);
}

export function airCutoff(d, humidity = 1) {
  if (d <= 1) return 22000;
  return Math.min(22000, Math.sqrt(3 / (1.6e-9 * humidity * d)));
}

export function direction(lp, yaw, pitch, p) {
  const dx = p[0] - lp[0], dy = p[1] - lp[1], dz = p[2] - lp[2], d = Math.hypot(dx, dy, dz);
  if (d < 1e-6) return { distance: 0, right: 0, front: 1, up: 0 };
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  let right = (dx * cy - dz * sy) / d, front = (-dx * sy - dz * cy) / d, up = dy / d;
  const cp = Math.cos(pitch || 0), sp = Math.sin(pitch || 0), f2 = front * cp + up * sp, u2 = up * cp - front * sp;
  return { distance: d, right, front: f2, up: u2 };
}

export function spatialParams(lp, yaw, pitch, p, o = {}) {
  const { distance, right, front, up } = direction(lp, yaw, pitch, p);
  const lateral = Math.asin(Math.max(-1, Math.min(1, right)));
  const itd = (HEAD / SPEED_OF_SOUND) * (Math.abs(lateral) + Math.abs(Math.sin(lateral)));
  const shadow = (side) => {
    const cosT = Math.max(-1, Math.min(1, side * right)), theta = Math.acos(cosT) * (180 / Math.PI);
    const alpha = 1.05 + 0.95 * Math.cos((theta / 150) * Math.PI);
    return 20 * Math.log10(Math.max(0.1, alpha)) - FRONT;
  };
  const elev = Math.asin(Math.max(-1, Math.min(1, up))) * (180 / Math.PI);
  const near = Math.max(0, 1 - distance / 0.8);
  const width = o.width ?? 1;
  return {
    distance,
    gain: (o.volume ?? 1) * attenuation(distance, o),
    delay: o.doppler ? (distance / SPEED_OF_SOUND) * o.doppler : 0,
    itd: [right > 0 ? itd * width : 0, right < 0 ? itd * width : 0],
    shadowDb: [shadow(-1) * width, shadow(1) * width],
    pinnaHz: Math.min(12000, Math.max(5000, 8000 + elev * 60)),
    pinnaDb: -9 * (1 - Math.abs(up) * 0.7) * width,
    backDb: -5 * Math.max(0, -front) * width,
    proximityDb: 4 * near,
    air: o.air === false ? 22000 : airCutoff(distance, o.air ?? 1),
    occlusion: o.occlusion ?? 0,
  };
}

export function occlusionFilter(amount, { lowpass = 700, gain = 0.3 } = {}) {
  return { cutoff: 22000 * Math.pow(lowpass / 22000, amount), gain: 1 + (gain - 1) * amount };
}

export function spatialize(mono, { listener = { position: [0, 1.7, 0], yaw: 0, pitch: 0 }, position, sr = 48000, block = 64, ...o } = {}) {
  const n = mono.length, extra = o.doppler ? Math.round(((o.maxDistance ?? 40) / SPEED_OF_SOUND) * o.doppler * sr) + 64 : 64;
  const L = new Float32Array(n + extra), R = new Float32Array(n + extra), total = n + extra;
  const posAt = typeof position === 'function' ? position : () => position;
  const lisAt = typeof listener === 'function' ? listener : () => listener;
  const air = biquad('lowpass', 20000, 0.707, 0, sr), occ = biquad('lowpass', 20000, 0.707, 0, sr);
  const ears = [0, 1].map(() => ({ shadow: biquad('highshelf', 1200, 0.7071, 0, sr), pinna: biquad('peaking', 8000, 2, 0, sr), back: biquad('highshelf', 4000, 0.7071, 0, sr), prox: biquad('lowshelf', 300, 0.7071, 0, sr) }));
  const line = new Float32Array(total + 1);
  const occlusionAt = typeof o.occlusion === 'function' ? o.occlusion : () => o.occlusion || 0;
  let prm, g = 0, gT = 0, dl = [0, 0], dT = [0, 0];
  for (let i = 0; i < total; i++) {
    if (i % block === 0) {
      const t = i / sr, ls = lisAt(t);
      prm = spatialParams(ls.position, ls.yaw || 0, ls.pitch || 0, posAt(t), { ...o, occlusion: 0 });
      const oc = occlusionFilter(occlusionAt(t), o.occlusionFilter);
      gT = prm.gain * oc.gain;
      air.set(Math.min(sr * 0.45, prm.air)); occ.set(Math.min(sr * 0.45, oc.cutoff));
      ears.forEach((e, c) => { e.shadow.set(1200, 0.7071, prm.shadowDb[c]); e.pinna.set(prm.pinnaHz, 2, prm.pinnaDb); e.back.set(4000, 0.7071, prm.backDb); e.prox.set(300, 0.7071, prm.proximityDb); });
      dT = [(prm.delay + prm.itd[0]) * sr, (prm.delay + prm.itd[1]) * sr];
      if (i === 0) { g = gT; dl = dT.slice(); }
    }
    g += (gT - g) * 0.004; dl[0] += (dT[0] - dl[0]) * 0.002; dl[1] += (dT[1] - dl[1]) * 0.002;
    line[i] = occ(air((i < n ? mono[i] : 0) * g));
    for (let c = 0; c < 2; c++) {
      const x = i - dl[c], k = Math.floor(x), u = x - k, a = k >= 0 ? line[k] : 0, b = k + 1 >= 0 && k + 1 <= i ? line[k + 1] : 0;
      const e = ears[c], y = e.prox(e.back(e.pinna(e.shadow(a + (b - a) * u))));
      (c ? R : L)[i] = y;
    }
  }
  return [L, R];
}
