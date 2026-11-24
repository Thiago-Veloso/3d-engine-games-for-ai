// Bigworld's land: the height and ground colors of a 16 km world (pure functions of x, z), shared by the cell builder in
// the workers (cells.js) and the main thread (heights for the player, picking and checks).
export const HALF = 8192; // the world spans -8192..8192 m on x and z

export function makeHeight({ fbm2, ridged2 }) {
  return (x, z) => {
    const region = fbm2(x * 0.00011, z * 0.00011, { octaves: 3, seed: 7 }) * 0.5 + 0.5;       // where the mountains are
    const range = Math.max(0, region - 0.42) / 0.58;
    const mountains = ridged2(x * 0.00042, z * 0.00042, { octaves: 5, seed: 3 }) * 520 * range * range;
    const hills = fbm2(x * 0.0021, z * 0.0021, { octaves: 4, seed: 11 }) * 28;
    const detail = fbm2(x * 0.019, z * 0.019, { octaves: 2, seed: 5 }) * 1.2;
    const plain = Math.max(0, 1 - Math.hypot(x, z) / 300); // flatter ground around the start
    return (mountains + hills) * (1 - plain * 0.8) + detail + 20;
  };
}

/** Terrain layer weights [dirt, rock, snow] (grass fills the rest) from height and slope. */
export function makeColor({ fbm2 }) {
  return (x, z, y, n) => {
    const slope = 1 - n[1], k = (v) => Math.min(1, Math.max(0, v));
    return [k(fbm2(x * 0.004, z * 0.004, { seed: 2 }) * 1.4 - 0.1), k((slope - 0.22) * 4), k((y - 330 + fbm2(x * 0.01, z * 0.01, { seed: 9 }) * 40) / 60)];
  };
}
