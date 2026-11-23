// Reference asset: a tree. type 'broadleaf' or 'conifer'. Bark and leaves are separate parts (two materials).
export function build({ seed = 1, type = 'broadleaf', height = 9, autumn = 0 } = {}, kit) {
  const conifer = type === 'conifer';
  const t = kit.tree({
    seed, height, shape: conifer ? 'conical' : 'round',
    trunkRadius: conifer ? height * 0.025 : height * 0.03,
    branches: conifer ? 9 : 8, leafSize: conifer ? 1.4 : 1.5, leafDensity: conifer ? 1.1 : 1.1, crown: 0.32, droop: conifer ? 0.5 : 0.15,
  });
  return {
    parts: [
      { mesh: t.bark, material: { name: 'bark', texture: kit.tex('bark', { color: conifer ? '#4a3a2e' : '#5d5246' }), scale: 1, wind: 1 } },
      { mesh: t.leaves, material: conifer
        ? { name: 'needles', texture: kit.tex('needles', { color: '#2b4527', light: '#4f6b35' }), alphaTest: 0.45, doubleSided: true, wind: 0.8, translucency: 0.35 }
        : { name: 'leaves', texture: kit.tex('leaves', { color: '#46662a', light: '#88a046', autumn }), alphaTest: 0.5, doubleSided: true, wind: 1, translucency: 0.55 } },
    ],
    collider: t.collider,
  };
}
