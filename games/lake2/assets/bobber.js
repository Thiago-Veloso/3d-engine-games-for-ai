// Fishing float: a quill-and-cork float, white below the waterline and red above with a thin black band, a slim antenna
// on top and a short stem below. Origin at the waterline (it floats with y = 0 at the water surface). Params: seed, size.
export function build({ seed = 1, size = 1 } = {}, kit) {
  const k = size;
  const body = kit.lathe([[0, -0.07], [0.0025, -0.07], [0.003, -0.045], [0.012, -0.03], [0.02, -0.008], [0.021, 0.004], [0.017, 0.022],
    [0.009, 0.036], [0.0035, 0.044], [0.0022, 0.1], [0, 0.104]].map(([r, y]) => [r * k, y * k]), { segments: 16 });
  body.colorize((q) => {
    const y = q[1] / k;
    if (y > 0.044) return [0.95, 0.38, 0.12];                         // the antenna: orange, easy to see
    if (y > 0.006) return [0.82, 0.08, 0.06];                         // red above the water
    if (y > 0.002) return [0.05, 0.05, 0.05];                         // a black band at the waterline
    return [0.78, 0.76, 0.7];                                           // white below
  });
  return { parts: [{ mesh: body, material: { name: 'float', color: '#ffffff', roughness: 0.25, castShadow: false } }] };
}
