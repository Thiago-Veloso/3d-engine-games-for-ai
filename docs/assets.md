# Assets: geometry, materials, textures

An asset is `games/<g>/assets/<name>.js`:

```js
export function build({ seed = 1, width = 4 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const body = kit.box(width, 3, 3, { radius: 0.05, base: true });
  const roof = kit.extrude([[-2.4, 0], [2.4, 0], [0, 1.6]], 3.4).translate(0, 3, -1.7);
  return {
    parts: [
      { mesh: body, material: { name: 'walls', texture: kit.tex('planks', { color: '#8a6440' }), scale: 1.2 } },
      { mesh: roof, material: { name: 'roof', texture: kit.tex('shingles'), scale: 1.5 } },
    ],
    collider: { type: 'box', size: [width, 3, 3] },   // or { type: 'cylinder', radius, height }
  };
}
```

Rules: origin at the base center, resting on y = 0, real size in meters, front facing +Z. One part per material. Params with defaults; randomness only from `seed`. Check it with `motor view` before reporting (tools.md).

## Mesh kit (`kit`)

Primitives (return a `Mesh`):

| Function | Notes |
|---|---|
| `box(w, h, d, { radius, segments, base })` | `radius` rounds every edge (bevel). `base: true` puts it on y = 0. |
| `plane(w, d, { segX, segZ })` | Faces up. |
| `cylinder(r, h, { radiusTop, segments, heightSegments, caps, center })` | Stands on y = 0. `cone(r, h)`. |
| `sphere(r, { widthSegments, heightSegments })`, `icosphere(r, detail)` | Icosphere is the base for rocks. |
| `torus(R, r, opts)`, `lathe(profile[[r, y]...], { segments })` | Lathe for posts, vases, lamps, columns. |
| `extrude(polygon[[x, y]...], depth)` | Polygon in XY, extruded along +Z. Gables, signs, trims. |
| `sweep(path[[x, y, z]...], { profile, radius, segments, caps })` | Tube or any closed 2D profile along a path. Branches, ropes, rails, pipes, beams. `radius` can be `t => scale`. |

Mesh methods (chainable, in place): `transform({ position, rotation, scale })`, `translate`, `rotate(xDeg, yDeg, zDeg)`, `scale`, `merge(...meshes)` / `Mesh.merge(...)`, `clone()`, `computeNormals({ flat })`, `weld(eps)`, `displace(fn)`, `noiseDisplace({ amount, frequency, octaves, seed })`, `deform(fn)`, `taper(fn)`, `bend(radPerMeter)`, `twist(radPerMeter)`, `colorize(fn)` (vertex tint, multiplies the texture), `wind(...)` (sway weight in vertex alpha), `uvBox(scale)`, `uvScale`, `flattenBelow(y)`, `bounds()`.

Generators: `terrain(...)`, `scatter(...)` (scene.md), `tree({ seed, height, trunkRadius, shape: 'round' | 'conical', branches, leafSize, leafDensity, crown, droop, lean })` returns `{ bark, leaves, collider }`, `grassClump({ seed, blades, height, width, spread, bend })`, `bush({ seed, radius, height, leafSize, density })`.

Noise (`kit.noise`): `rng(seed)` (with `.range`, `.int`, `.pick`, `.sign`, `.gauss`), `noise2`, `noise3`, `fbm2`, `fbm3`, `ridged2`, `worley2`. `kit.math`: `smoothstep`, `lerp`, `clamp`, vectors and matrices.

## Materials

```js
{
  name: 'walls',                 // shown in reports; materials with equal specs are shared
  texture: kit.tex('planks', { color: '#8a6440' }, { seed: 2 }),  // procedural texture set (albedo, normal, ao/rough/metal)
  color: '#ffffff',              // tint multiplier
  roughness: 1, metallic: 0,     // multiplier / added to the texture values (used directly without texture)
  normalScale: 1,
  scale: 1,                      // meters per texture tile
  triplanar: false,              // project from 3 axes, no UVs needed (rocks, cliffs, organic shapes)
  alphaTest: 0,                  // 0.4..0.6 for leaves and cut-outs (uses texture alpha)
  doubleSided: false,
  translucency: 0,               // light through thin surfaces: leaves 0.5, grass 0.3
  wind: 0,                       // sway strength, scaled per vertex by mesh.wind()
  emissive: '#000000', emissiveStrength: 1,
  maxDistance: 0,                // fade out and cull beyond this distance (grass, small props)
  castShadow: true, reflect: true,
  textureSize: 1024,             // cap; quality settings may lower it
}
```

## Procedural textures

Built-in recipes (`tools/texture/recipes.js`) with their main params:

| Recipe | Params |
|---|---|
| `grass` | color, dry, dark, dryAmount |
| `dirt` | color, light, pebble, pebbles |
| `rock` | color, dark, lichen, lichenAmount, cracks |
| `sand` | color, dark, ripples |
| `bark` | color, light, ridges |
| `planks` | color, variation, plankCount, weathered, gap |
| `shingles` | color, rows, cols, variation |
| `stones` | color, mortar, scale, variation |
| `plaster` | color, grime, grimeAmount |
| `metal` | color, rust, rustAmount, brushed |
| `fabric` | color, threads |
| `leaves` | color, light, count, leafLength, leafWidth, autumn (alpha cut-out) |
| `needles` | color, light, twigs (alpha cut-out) |
| `waterNormal` | (used by water) |
| `solid` | color, rough, metal, noise |

A game can add recipes in `games/<g>/textures/<file>.js` and use them with `kit.tex('myRecipe', params, { module: '/games/<g>/textures/<file>.js' })`. A recipe is `(t, params) => void`:

```js
export function moss(t, { color = '#3f5a24' } = {}) {
  const c = t.color(color);
  t.each((u, v) => {
    const n = t.fbm(u, v, { freq: 8, octaves: 5 }) * 0.5 + 0.5;   // freq integer or [fu, fv]: always tiles
    return { color: c.map((k) => k * (0.7 + n * 0.4)), height: n, rough: 0.9 };  // also ao, metal, alpha
  });
  t.autoAO(1); t.normalStrength = 2;
}
```

Helpers on `t`: `color(hex)`, `mix(a, b, t)`, `ramp([[t, hex]...], x)`, `noise`, `fbm`, `ridged`, `worley` (returns `{ f1, f2, id }`), `warp(u, v, { freq, amount })`, `rng`, `autoAO(strength)`, `normalStrength`. Textures are generated in web workers at load and cached; keep recipes O(pixels × small constant).

## Making things look good

- Bevel hard edges (`box(..., { radius })`): razor-sharp corners look fake.
- Real scale, real proportions: a door is 2 m, a step 18 cm, a table 75 cm.
- Break symmetry and repetition: vary seeds, rotate, scale, tilt slightly, add wear and small props.
- Vertex `colorize` for cheap ambient occlusion: darker at the base and inside crevices.
- Foliage: alpha-tested cards + `translucency` + `wind`; normals pointing out of the crown (the tree generator does this).
- More in `agents/knowledge/art-direction.md`.
