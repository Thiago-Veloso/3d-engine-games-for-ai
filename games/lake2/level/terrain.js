// Lake2 terrain: the lake basin among gentle hills and far ridges (the old lakeside's landform), a flat pad for the cabin,
// a worn footpath from the meadow to the porch, the wet band along the shore. Exports the layout constants and height().
export const WATER = 0;
export const LAKE = { x: 0, z: -40, r: 38 };
export const CABIN = { x: 35, z: -15, yaw: -100, pad: 1.55 };      // cabin center, facing the lake (front +Z turned west)
export const START = { x: 11, z: 4, yaw: -42 };
// the footpath: from the meadow to the cabin's porch steps (x, z points)
export const PATH = [[2, 18], [7, 10], [13, 3], [19, -3], [25, -8.5], [29.2, -13.9]];

/** Distance from (x, z) to the footpath polyline. */
export function pathDistance(x, z) {
  let best = Infinity;
  for (let i = 0; i < PATH.length - 1; i++) {
    const [ax, az] = PATH[i], [bx, bz] = PATH[i + 1], dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

export function makeHeight(kit) {
  const { fbm2, ridged2 } = kit.noise, { smoothstep } = kit.math;
  const natural = (x, z) => {
    const hills = fbm2(x * 0.012, z * 0.012, { octaves: 5, seed: 3 }) * 6 + fbm2(x * 0.05, z * 0.05, { octaves: 3, seed: 8 }) * 0.8;
    const dl = Math.hypot(x - LAKE.x, (z - LAKE.z) * 1.25) + fbm2(x * 0.03, z * 0.03, { seed: 5 }) * 10;
    const basin = smoothstep(LAKE.r + 22, LAKE.r - 8, dl);
    const far = smoothstep(120, 210, Math.hypot(x, z + 40));
    const mountains = ridged2(x * 0.006, z * 0.006, { octaves: 6, seed: 11 }) * 70 * far;
    return 2.5 + hills * (1 - basin * 0.85) - basin * 6.5 + mountains;
  };
  return (x, z) => {
    let y = natural(x, z);
    const d = Math.hypot(x - CABIN.x, z - CABIN.z);                // the cabin's pad: level ground, blended out by 11 m
    y += (CABIN.pad - y) * smoothstep(11, 5.5, d);
    const p = pathDistance(x, z);                                    // the path is worn a few centimeters into the ground
    y -= 0.06 * smoothstep(1.1, 0.3, p);
    return y;
  };
}
