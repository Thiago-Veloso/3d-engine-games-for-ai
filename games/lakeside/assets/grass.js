// Reference asset: a clump of grass blades. Rendered by the thousands with instances(), faded out by maxDistance.
export function build({ seed = 1, height = 0.45 } = {}, kit) {
  return {
    parts: [{ mesh: kit.grassClump({ seed, height, blades: 22, width: 0.018, spread: 0.22 }), material: { name: 'grass-blades', color: '#4b6527', roughness: 0.8, doubleSided: true, wind: 1.2, translucency: 0.3, maxDistance: 45, castShadow: false } }],
  };
}
