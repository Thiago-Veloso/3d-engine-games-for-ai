const RAD = Math.PI / 180;

export function parseBVH(text) {
  const tokens = text.split(/\s+/).filter(Boolean);
  let i = 0;
  const joints = [], stack = [];
  const next = () => tokens[i++];
  while (i < tokens.length) {
    const t = next();
    if (t === 'ROOT' || t === 'JOINT') {
      const joint = { name: next(), parent: stack.length ? stack[stack.length - 1] : -1, offset: [0, 0, 0], channels: [], end: null };
      joints.push(joint);
      stack.push(joints.length - 1);
    } else if (t === 'End') {
      next();
      const end = { parent: stack[stack.length - 1] };
      stack.push(end);
    } else if (t === 'OFFSET') {
      const v = [+next(), +next(), +next()], top = stack[stack.length - 1];
      if (typeof top === 'number') joints[top].offset = v; else joints[top.parent].end = v;
    } else if (t === 'CHANNELS') {
      const n = +next(), list = [];
      for (let k = 0; k < n; k++) list.push(next());
      joints[stack[stack.length - 1]].channels = list;
    } else if (t === '}') stack.pop();
    else if (t === 'MOTION') break;
  }
  next();
  const frames = +next();
  next(); next();
  const frameTime = +next();
  const width = joints.reduce((s, j) => s + j.channels.length, 0);
  const data = new Float32Array(frames * width);
  for (let k = 0; k < data.length; k++) data[k] = +tokens[i++];
  return { joints, frames, frameTime, width, data, index: new Map(joints.map((j, k) => [j.name, k])) };
}

const qAxis = (ax, deg) => { const a = deg * RAD * 0.5, s = Math.sin(a); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(a)]; };
export const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
export const qRot = (q, v) => {
  const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
};
const AXES = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };

export function bvhFrame(bvh, f) {
  const { joints, width, data } = bvh, row = f * width, local = [], world = [];
  let c = row;
  for (let j = 0; j < joints.length; j++) {
    const J = joints[j];
    let p = J.offset.slice(), q = [0, 0, 0, 1];
    for (const ch of J.channels) {
      const v = data[c++];
      if (ch.endsWith('position')) p[{ X: 0, Y: 1, Z: 2 }[ch[0]]] = v + (J.parent < 0 ? 0 : J.offset[{ X: 0, Y: 1, Z: 2 }[ch[0]]]);
      else q = qMul(q, qAxis(AXES[ch[0]], v));
    }
    local.push({ p, q });
    if (J.parent < 0) world.push({ p, q });
    else {
      const P = world[J.parent];
      world.push({ p: P.p.map((x, k) => x + qRot(P.q, J.offset)[k]), q: qMul(P.q, q) });
    }
  }
  return { local, world };
}
