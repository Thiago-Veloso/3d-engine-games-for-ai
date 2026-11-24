export async function build({ height = 1.8, pose = 'stand', seat = 0.45 * height / 1.8 } = {}, kit) {
  const { sdf } = kit, H = height;
  const limb = (a, b, r1, r2) => sdf.roundCone(a, b, r1 * H, r2 * H);
  const P = (x, y, z) => [x * H, y * H, z * H];
  const torso = (yHip, zHip, lean) => {
    const at = (y, z = 0) => [0, yHip + y * H, zHip + z * H - lean * y * H];
    return [
      sdf.ellipsoid(0.095 * H, 0.06 * H, 0.07 * H).move(...at(0.02, -0.01)),
      limb(at(0.03, -0.005), at(0.14, -0.01), 0.078, 0.082),
      limb(at(0.16, -0.01), at(0.26, -0.005), 0.09, 0.07),
      limb(at(0.3, 0), at(0.36, 0.005), 0.03, 0.03),
      sdf.ellipsoid(0.05 * H, 0.065 * H, 0.058 * H).move(...at(0.415, 0.01)),
      ...[1, -1].map((k) => limb([k * 0.075 * H, ...at(0.28).slice(1)], [k * 0.12 * H, ...at(0.29).slice(1)], 0.032, 0.03)),
    ];
  };
  const parts = [];
  if (pose === 'sit') {
    const yHip = seat + 0.035 * H, zHip = -0.06 * H, thigh = 0.245 * H, shin = 0.245 * H, ankle = 0.04 * H;
    const knee = [0, yHip + 0.01 * H, zHip + thigh];
    const dy = Math.max(0, knee[1] - ankle), dz = Math.sqrt(Math.max(0, shin * shin - Math.min(dy, shin) ** 2));
    const foot = [0, knee[1] - Math.min(dy, shin), knee[2] + dz * 0.6];
    parts.push(...torso(yHip, zHip, -0.05));
    for (const k of [1, -1]) {
      const x = k * 0.085 * H;
      parts.push(limb([x, yHip, zHip], [x, knee[1], knee[2]], 0.062, 0.042));
      parts.push(limb([x, knee[1], knee[2]], [x, foot[1], foot[2]], 0.04, 0.026));
      parts.push(limb([x, foot[1] - 0.01 * H, foot[2] - 0.02 * H], [x, foot[1] - 0.012 * H, foot[2] + 0.1 * H], 0.025, 0.022));
      const sh = [k * 0.12 * H, yHip + 0.29 * H, zHip + 0.015 * H], el = [k * 0.14 * H, yHip + 0.1 * H, zHip + 0.04 * H], wr = [k * 0.13 * H, yHip + 0.04 * H, zHip + 0.17 * H];
      parts.push(limb(sh, el, 0.03, 0.024), limb(el, wr, 0.023, 0.018));
    }
  } else {
    const yHip = 0.52 * H;
    parts.push(...torso(yHip, 0, 0));
    for (const k of [1, -1]) {
      const x = k * 0.085 * H;
      parts.push(limb([x, yHip, 0], P(k * 0.075, 0.285, 0.005), 0.062, 0.042));
      parts.push(limb(P(k * 0.075, 0.285, 0.005), P(k * 0.07, 0.045, -0.01), 0.04, 0.026));
      parts.push(limb(P(k * 0.07, 0.022, -0.03), P(k * 0.075, 0.018, 0.09), 0.025, 0.022));
      parts.push(limb(P(k * 0.12, 0.81, 0), P(k * 0.15, 0.63, -0.01), 0.03, 0.024), limb(P(k * 0.15, 0.63, -0.01), P(k * 0.155, 0.485, 0.02), 0.023, 0.018));
    }
  }
  const shape = sdf.union(...parts, 0.012 * H).intersect(sdf.plane([0, -1, 0], 0));
  const mesh = await kit.sdf.mesh(shape, { voxel: 0.01 * H, simplify: 0.002 * H });
  return { parts: [{ mesh, material: { name: 'reference figure', color: '#6f7f95', roughness: 0.8, lod: false } }] };
}
