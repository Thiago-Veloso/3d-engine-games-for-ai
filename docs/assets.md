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

An asset may also return `lights: [{ position, color, intensity, range, type, direction, angle, flicker }]` with positions relative to the asset; they are placed with it (a lantern, a fireplace). Make the bulb or flame part `emissive` so it glows.

Rules: origin at the base center, resting on y = 0, real size in meters, front facing +Z. One part per material. Params with defaults; randomness only from `seed`. Check it with `motor view` before reporting (tools.md).

## Colliders

`collider` is one collider or an array. Coordinates are in the asset's local space (meters); the placement transform (position, yaw, scale) is applied when the asset is added.

| Field | Meaning |
|---|---|
| `type` | `'box'` or `'cylinder'` |
| `size: [w, h, d]` | Box size. |
| `center: [x, y, z]` | Box offset: x and z of its center, **y of its bottom** (default `[0, 0, 0]`). |
| `yaw` | Extra box rotation about Y in degrees (an angled wall). |
| `radius`, `height`, `base` | Cylinder size; `base` is the y of its bottom. |
| `walkable: true` | Its top is a floor: the player stands and walks on it, steps up onto it (rise up to 0.35 m) and falls off its edges. |
| `name` | Lets game code find it (`scene.colliders(id, 'door')`). |
| `surface` | What it is made of, for footstep sounds: `'wood'`, `'stone'`, ... (scene.md, Sound). Put it on walkable colliders. |

Without `walkable` a collider is a wall: it blocks the player at any height from its bottom to its top (ledges under 0.35 m are stepped over without being stood on). A collider resting on the ground (bottom y = 0) reaches 1 m below it, so slopes leave no gap.

```js
collider: [
  { type: 'box', size: [3, 0.6, 2], walkable: true, name: 'porch', surface: 'wood' }, // porch deck, top 0.6 m
  { type: 'box', size: [1.2, 0.4, 0.3], center: [0, 0, 1.15], walkable: true },       // upper step, top 0.4 m
  { type: 'box', size: [1.2, 0.2, 0.3], center: [0, 0, 1.45], walkable: true },       // lower step, top 0.2 m (solid from the ground)
  { type: 'box', size: [5, 0.6, 4], center: [0, 0, -3], walkable: true, name: 'floor' }, // cabin floor
  { type: 'box', size: [5, 2.6, 0.15], center: [0, 0.6, -5], name: 'wall-back' },     // wall standing on the floor
  { type: 'box', size: [1.0, 2.0, 0.08], center: [0, 0.6, -1], name: 'door' },        // switch off when the door opens
]
```

Tips: make floors solid boxes from the ground up (or slabs with a real `center[1]`); keep step rises 0.15 to 0.3 m; leave the doorway between two wall boxes and give the door its own named box. A deck lower than the player's head blocks walking under it.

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
  lod: true,                     // automatic simpler versions at distance (false keeps full detail everywhere)
}
```

## Custom material shaders

Any material can change how it moves, what its surface is and how it is lit, in WGSL, without touching the engine. Each hook is a list of statements that edits one variable; shadows use the same vertex hook.

```js
material: {
  name: 'flag', color: '#c0392b', doubleSided: true, params: [2.5, 0.25],           // 8 custom floats: mat.user[0].xyzw, mat.user[1].xyzw
  shader: {
    vertex: 'wp.z += sin(local.x * mat.user[0].x - t * 4.0) * mat.user[0].y;',        // edit wp (world position); local, nrm, uv, origin, t
    surface: 's.emissive = vec3f(1.0, 0.4, 0.1) * (0.5 + 0.5 * sin(t * 3.0));',       // edit s: albedo, N, rough, metal, ao, translucency, emissive
    color: 'col = floor(col * 4.0) / 4.0;',                                           // edit col: lit color before fog (toon, rim, hologram)
    functions: 'fn myHelper(x: f32) -> f32 { return x * x; }',
  },
}
```

Engine data is available as `frame.*` (camPos, sunDir, sunColor, time in `frame.camPos.w`, wind). Change `params` at runtime by editing the material spec and calling `engine.renderer.writeMaterial(material)`. Each distinct shader is compiled once; keep the number of different shaders small.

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
