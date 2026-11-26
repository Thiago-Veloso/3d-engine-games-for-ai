# Assets: geometry, materials, textures

An asset is `games/<g>/assets/<name>.js`:

```js
const TEX = '/games/<g>/textures/surfaces.js';   // the game's texture recipes (Procedural textures below)

export function build({ seed = 1, width = 4 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const body = kit.box(width, 3, 3, { radius: 0.05, base: true });
  const roof = kit.extrude([[-2.4, 0], [2.4, 0], [0, 1.6]], 3.4).translate(0, 3, -1.7);
  return {
    parts: [
      { mesh: body, material: { name: 'walls', texture: kit.tex('planks', { color: '#8a6440' }, { module: TEX }), scale: 1.2 } },
      { mesh: roof, material: { name: 'roof', texture: kit.tex('shingles', {}, { module: TEX }), scale: 1.5 } },
    ],
    collider: { type: 'box', size: [width, 3, 3] },   // or { type: 'cylinder', radius, height }
  };
}
```

An asset may also return `lights: [{ position, color, intensity, range, type, direction, angle, flicker, shadow }]` with positions relative to the asset; they are placed with it (a lantern, a fireplace). Make the bulb or flame part `emissive` so it glows.

A part may carry a `name` (`{ name: 'rear leg left', mesh, material }`, or a mesh made with `named`): reports (`motor inspect`, `view --inspect`, `engine.assets()`) use it. Named meshes keep their names through `Mesh.merge`, `weld`, transforms, `deform` and `computeNormals`, so one merged part (one material, one draw) still knows its pieces: `inspect` then adds `parts`, each piece's own topology and issues (which leg is open), and `engine.assets()` lists the names. Unwrap, booleans and simplification return unnamed meshes: name the result.

Rules: origin at the base center, resting on y = 0, real size in meters, front facing +Z. One part per material. Params with defaults; randomness only from `seed`. A builder may be `async` (the modeling tools are awaited). Check it with `motor inspect` and `motor view --inspect` before reporting (modeling.md, tools.md).

## Colliders

`collider` is one collider or an array. Coordinates are in the asset's local space (meters); the placement transform is applied when the asset is added (position, yaw and scale for boxes and cylinders; the full rotation for the other shapes). Every collider is solid in the physics world (physics.md): the player, characters, bodies and rays meet it.

| Field | Meaning |
|---|---|
| `type` | `'box'` or `'cylinder'` (light records, thousands are cheap), or `'sphere'`, `'capsule'`, `'hull'` (convex hull of `mesh` or `points`), `'mesh'` (triangle mesh, static: concave floors, bowls, caves): physics.md, Shapes. |
| `size: [w, h, d]` | Box size. |
| `center: [x, y, z]` | Box offset: x and z of its center, **y of its bottom** (default `[0, 0, 0]`). |
| `yaw` | Extra box rotation about Y in degrees (an angled wall). |
| `radius`, `height`, `base` | Cylinder size; `base` is the y of its bottom. |
| `walkable` | Every top with a walkable slope is a floor (the player steps up rises to 0.35 m, stands, falls off edges). `walkable: false`: never stood on (a fence top, a slippery pole). |
| `name` | Lets game code find it (`scene.colliders(id, 'door')`). |
| `surface` | A free tag the game reads (`scene.engine.player.ground.surface`), e.g. `'wood'` or `'stone'` for its own footstep sounds. |
| `friction`, `restitution`, `density`, `layer`, `mask`, `trigger` | Physics material and filtering (physics.md); used when the asset becomes a body (`add(asset, { body: 'dynamic' })`). |

A box or cylinder resting on the ground (bottom y = 0) reaches 1 m below it, so slopes leave no gap. Its sides are walls at any height; a ledge up to 0.35 m is stepped onto.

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

Primitives (return a `Mesh`; sizes in meters, uvs in meters so one texture tile covers 1 m):

| Function | Notes |
|---|---|
| `box(w, h, d, { radius, segments, base })` | `radius` rounds every edge (bevel). `base: true` puts it on y = 0. |
| `plane(w, d, { segX, segZ })` | Faces up. |
| `cylinder(r, h, { radiusTop, segments, heightSegments, caps, center })` | Stands on y = 0. `cone(r, h)`. |
| `sphere(r, { widthSegments, heightSegments })`, `icosphere(r, detail)` | Icosphere is the base for rocks. |
| `torus(R, r, opts)` (around Y), `lathe(profile[[r, y]...], { segments })` (profile bottom to top) | Lathe for posts, vases, lamps, columns. |
| `extrude(polygon[[x, y]...], depth, opts)` | Polygon in XY (either winding), extruded along +Z from z = 0. Gables, signs, trims, boards, rails, legs, any machined or worked part. `bevel`: eased edges where the sides meet the caps, a radius in meters (a number, `(p, i) => r` per outline point, or `{ front, back }` for the +Z and z = 0 edges; clamped to half the depth; where it is larger than a corner's own radius that corner's arc folds into a sharp corner as a real offset does); `bevelShape` `'round'` (quarter circle, smooth normals, default) or `'chamfer'` (a flat 45 degree strip with hard edges); `bevelSegments` (3). `corners`: rounds the outline's corners first (as `outline.fillet`: a number, an array per corner or a function; `cornerSegments` per 90 degrees, 3). `maxEdge`: splits long outline edges (for bending or warping afterwards); `levels`: extra rings at these z (the same). `crease` (40 degrees): outline corners sharper than this get hard normals, softer ones smooth. uvs in meters: u along the outline (sheared at mitred bevel corners so the strips do not skew), v along the profile across the bevels; caps planar. Closed result. `triangulate(polygon)` gives the index triples of any simple polygon, either winding (triangles wind as the polygon does): ear clipping that picks the best-shaped ear first, with straight runs of collinear points, repeated points and nearly degenerate corners handled, so no point is left out and the cap meets the walls without a crack; then edges are flipped toward a Delaunay triangulation (largest smallest angle), so long straight runs join across the shape in strips instead of fans and survive a later bend or sag. |
| `sweep(path[[x, y, z]...], { profile, radius, segments, caps })` | Tube or any closed 2D profile along a path. Branches, ropes, rails, pipes, beams. `radius` can be `t => scale`. |

Mesh methods (chainable, in place): `computeTangents()` (MikkTSpace tangents from the uv layout, the convention of Blender, Substance, xNormal and glTF, so a normal map baked by those tools shades as baked; vertices on mirrored uv seams are split; without tangents the engine derives a frame per pixel), `transform({ position, rotation, scale })`, `translate`, `rotate(xDeg, yDeg, zDeg)`, `scale`, `merge(...meshes)` / `Mesh.merge(...)`, `clone()`, `computeNormals({ flat, crease, groups })` (no options: smooth across shared vertices; `crease` in degrees: smooth where faces meet at less, a hard edge where more, across uv seams and split vertices alike, angle-weighted; `groups`: smoothing groups, `'parts'` (never smooth across named parts), an array per triangle or `t => id`; vertices are split where normals differ), `named(name)` (every triangle of the mesh belongs to that part; also `mesh.name = ...`), `parts()` (`[{ name, triangles, bounds }]`), `part(name | fn)` (a new mesh of those triangles), `groupOf(t)`, `weld(eps)`, `mirror(axis, { at, keep, clip, weld, seam })` (clip on a plane, mirror the kept half, weld the seam), `splitFaces()`, `facets({ angle })`, `paintFaces(fn, { palette })`, `jitterColors({ amount, hue, saturation, seed, by })` (modeling.md, Stylized low-poly characters), `displace(fn)`, `noiseDisplace({ amount, frequency, octaves, seed })`, `deform(fn, { normals })` (moves every vertex by `fn([x, y, z], i) => [x, y, z]` and carries normals and tangents through the deformation's Jacobian, so hard edges stay hard and smooth surfaces stay smooth; a deformation that mirrors the mesh also turns its triangles so it stays outward; `normals: false` leaves them), `taper(fn)`, `bend(radPerMeter)`, `twist(radPerMeter)` (all built on `deform`; give the mesh enough rings to bend, e.g. `extrude`'s `levels`), `colorize(fn)` (vertex tint, multiplies the texture), `wind(...)` (sway weight in vertex alpha), `uvBox(scale)`, `uvScale`, `flattenBelow(y)`, `bounds()`.

Simplification: `mesh.simplify({ ratio | triangles, error, lockBorder, weights, attributeError })` keeps fewer triangles with the same look (QEM, below) and sets `mesh.simplifyError` (meters from the original surface); `error` bounds only how far the surface moves, so a gently curved surface (a dished seat, a hull) can collapse into a few large triangles whose interpolated normals no longer follow the curve and shade in visible wedges under a grazing light; `attributeError` also bounds how far the normals (and colors) may drift, in the units of `weights` (with `weights: { normal: 1 }` it is about the normal error in radians: 0.05 is 3 degrees); `shading: { angle, size }` bounds it only where it shows: a collapse may not tilt the normals by more than `angle` degrees (or the normal variation already at that vertex) over a region wider than `size` times `error` (the automatic levels use it); `kit.simplify(data, opts)`, `kit.simplifyChain(data, [{ triangles | ratio | error }], { minReduction, relax })` (nested levels from one run; with `triangles` or `ratio` it stops when a level would remove less than `minReduction`, 0.25, of the previous one's triangles; with `error` alone a target that cannot remove that much is skipped and the next one tried; `relax: false` never relaxes seams, as above) and `kit.measureError(a, b)` work on mesh data (`mesh.toData()`, `kit.gltf` parts), and `Mesh.fromData(data)` turns data back into a mesh. Use them for an asset's own low-poly variant; the automatic levels of detail below need nothing.

Modeling beyond primitives (modeling.md): `kit.sdf` (shapes from signed distances: smooth and chamfered booleans, domain operations, noise displacement, colors and regions; `await kit.sdf.mesh(shape, { voxel })` meshes it with sharp features and adaptive density), `kit.csg` (`await kit.csg.subtract(wall, door, window)`: exact booleans on meshes that keep uvs), `kit.unwrap` (`await kit.unwrap(mesh, { layout: 'tile' | 'atlas', target })`: automatic uvs) and `kit.inspect(mesh)` (what is wrong with a mesh). They run in the worker pool and are cached across visits; `kit.offthread.simplify` and `kit.offthread.simplifyChain` do the same for simplification.

Generators: `terrain(...)`, `scatter(...)` (scene.md). Trees, grass, rocks and every other kind of object are built by the game with the primitives and mesh methods (`games/sandbox/foliage-test.js` builds a small tree: swept branches plus crossed leaf cards). Write a builder once per game with params and seeds, then vary it.

Low-level: `new kit.Mesh()`, `addVertex(position, normal, uv, color, extra)` (color alpha = wind weight), `addTri`, `addQuad`, `vertexCount`.

Optional vertex attributes, carried to the GPU only by meshes that have them: `tangent` ([x, y, z, handedness]), `uv2` (a second uv set: masks, decals, lightmaps), `joints` and `weights` (4 joint indices and 4 weights: skinning, when the asset returns a `skeleton`; `kit.autoWeights` sets them, animation.md). Without a skeleton they are carried but not used. Set them with `addVertex(p, n, uv, c, { uv2: [u, v] })` or `mesh.setAttribute(i, 'uv2', [u, v])`; `mesh.attributes` lists them; vertices that never set one get its default (tangent [1, 0, 0, 1], uv2 [0, 0], joints 0, weights [1, 0, 0, 0]). `merge`, `weld`, `computeNormals`, `transform` and the automatic LOD keep them. Each distinct set of attributes compiles its own pipelines (once, at load).

Outlines (`kit.outline`, 2D polygons as `[[x, y], ...]` for `extrude`, `lathe`, `sweep` and caps): `rect(x0, y0, x1, y1)`, `roundedRect(w, h, radius)`, `fillet(poly, radius, { segments })` (rounds each corner with a true arc tangent to both sides; `radius` a number, an array per corner or `(p, i) => r`; clamped so neighbouring arcs never overlap; `segments` per 90 degrees, 3), `resample(poly, maxEdge, { closed })` (extra points so no edge is longer than `maxEdge`: outlines that will be bent or warped), `area(poly)` (positive when counter-clockwise), `ccw(poly)`, `triangulate(poly)`.

Noise (`kit.noise`): `rng(seed)` (with `.range`, `.int`, `.pick`, `.sign`, `.gauss`), `noise2`, `noise3`, `fbm2`, `fbm3`, `ridged2`, `worley2`. `kit.math`: `smoothstep`, `lerp`, `clamp`, vectors and matrices.

## Materials

```js
{
  name: 'walls',                 // shown in reports; materials with equal specs are shared
  texture: kit.tex('planks', { color: '#8a6440' }, { module: TEX, seed: 2 }),  // procedural texture set (albedo, normal, ao/rough/metal)
  color: '#ffffff',              // tint multiplier
  roughness: 1, metallic: 0,     // multiplier / added to the texture values (used directly without texture)
  normalScale: 1,
  scale: 1,                      // meters per texture tile
  triplanar: false,              // project from 3 axes, no UVs needed (rocks, cliffs, organic shapes)
  alphaTest: 0,                  // 0.4..0.6 for leaves and cut-outs (uses texture alpha)
  opacity: 1, transmission: 0,   // transparency: < 1 covers partly (film, hologram); transmission: glass, liquids (rendering.md)
  ior: 1.5, thickness: 0.02,     // refraction index (water 1.33) and meters of material the light crosses
  doubleSided: false,
  translucency: 0,               // light through thin sheets: thin leaves and blades 0.6..0.9 (rendering.md, Foliage)
  translucencyColor: '#ffffff',  // tint of that light (warm for leaves: '#f0f08a')
  specular: 0.5, sheen: 0,       // reflectance (0.5 = 4%; waxy leaves 0.35..0.5); fuzz rim (with sheenColor, sheenRoughness)
  ground: false,                 // grass grows on it and its far tint reaches it (terrain always is ground)
  decals: true,                  // receives projected decals (rendering.md, Decals)
  wind: 0,                       // sway strength, scaled per vertex by mesh.wind()
  emissive: '#000000', emissiveStrength: 1,
  maxDistance: 0,                // fade out and cull beyond this distance (grass, small props)
  castShadow: true, reflect: true,
  textureSize: 1024,             // cap; quality settings may lower it
  compress: undefined,           // true / false: block-compress this material's recipe sets (default: the scene's setting)
  vertexColor: 'tint',           // 'data': vertex colors do not tint the surface (they carry data for masks, solid recipes, shaders)
  lod: true,                     // automatic levels of detail (false keeps full detail everywhere; { ... } options, below)
  meshlets: false,               // true: clusters culled on the GPU (dense opaque meshes in numbers; rendering.md, Meshlets)
  layers: [],                    // coats over this surface, placed by masks (Layered materials, below)
  mapping: 'uv',                 // 'world': the base on world x and z (terrain, floors across pieces); 'uv2': on the second uv set (a solid texture's atlas); see Surface features
  antiTiling, detail, parallax, bake, variation, variationScale,   // surface features (below), off by default
  params: [],                    // up to 16 floats for custom shaders (mat.user[0..3])
  maps: [],                      // up to 4 extra textures for custom shaders (userTex0..3), see below
  albedoMap, normalMap, ormMap, emissiveMap,  // image files: kit.image('media/x.png'), kit.orm({...}); see import.md
}
```

### Layered materials

`layers` puts several surfaces on one mesh: the material's own surface is the bottom layer, and each entry of `layers` is a coat on top, in order, placed by a mask. Moss on the tops of rocks, mud splashed up a wall and damp above it, snow on whatever faces the sky, puddles in the hollows of a path, a terrain splatted with many surfaces: all the same tool, through the material system (same textures, hooks, shadows and levels of detail as any material).

```js
material: {
  name: 'path', texture: tex('grass'), scale: 3,                       // the bottom layer
  layers: [
    { texture: tex('mud'), scale: 2, mapping: 'world', heightBlend: 0.25, mask: { noise: { scale: 4, range: [0.5, 0.62] } } },
    { texture: tex('cobbles'), mapping: 'world', mask: { map: { ...tex('pathMask'), map: 'orm' }, channel: 'a', mapScale: 14 } },
    { texture: tex('rock'), mapping: 'triplanar', mask: { facing: [0.9, 0.75] } },                  // steep slopes
    { texture: tex('snow'), normal: 'over', heightBlend: 0.2, mask: { facing: [0.5, 0.8], altitude: [12, 16] } },
    { color: '#9a9a9a', roughness: 0.04, normalScale: 0, heightBlend: 0.08,                        // puddles: no texture
      mask: { altitude: [0.12, 0.06], noise: { scale: 1.5, range: [0.25, 0.5] }, space: 'object' } },
  ],
}
```

A layer:

| Field | Meaning |
|---|---|
| `texture` | a recipe ref (`kit.tex`). Without one the layer is the surface below, changed by the fields below: wet (darker `color`, low `roughness`, `normalScale` toward 0 flattens), dusty (lighter, rougher), painted over |
| `scale`, `mapping` | meters per tile (default the material's); `'uv'` (default, or `'triplanar'` on a triplanar material), `'uv2'`, `'triplanar'` (object space, like the base), `'world'` (planar on world x and z: terrain, floors that continue across pieces) |
| `color`, `roughness`, `metallic`, `normalScale` | as on a material: tint, multiplier, added, normal strength |
| `normal` | `'cover'` (default: the layer's own relief replaces what is under it: moss, mud, gravel) or `'over'` (a thin coat that keeps the bumps below: light snow, dust, paint) |
| `blend` | how the layer combines with what is under it: one mode for albedo and roughness (`'screen'`) or `{ albedo, roughness, normal }`. Modes: `'replace'` (the layer's value; default for textured layers), `'multiply'` (darkens; default for texture-less layers, whose `color` and `roughness` are then multipliers as before), `'screen'` (lightens: dust, sun bleaching, worn-through finish), `'overlay'` (darker below mid gray, lighter above: a mid-gray grunge or detail texture is neutral), `'add'`. Albedo blends work on the color as authored (sRGB), like an image editor; roughness on its 0..1 value (with `'replace'` and `'add'` a texture-less layer's `roughness` is the value or the amount added, negative lowers it). Normal: `'replace'` (same as `normal: 'cover'`), `'over'` (or `'add'`: the layer's relief on top of the one below), `'keep'` (the normal below untouched: stains, paint). Then the mask mixes the result in |
| `heightBlend` | 0 blends by the mask alone; above 0 (0.05 to 0.3: the width of the transition) the layer fills the low parts of the surface below first and its own high parts show first, by the heights in the textures (the fourth channel of the orm map): water in the gaps between stones, moss in the cracks, sand between pebbles |
| `amount` | 0..1, multiplies the mask: the knob to animate (rain soaking a street, snow piling up). Change it on `material.spec.layers[i]` and call `engine.renderer.writeMaterial(material)`: no recompile |
| `mask` | where the layer goes: every term given multiplies the others (below) |

Mask terms (each optional; all given are multiplied, then clamped to 0..1):

| Term | Gives 1 where |
|---|---|
| `vertex: 'r' \| 'g' \| 'b' \| 'a'` | the mesh's vertex color channel is 1 (painted masks; a material that reads vertex color as a mask no longer tints by it; `a` is the wind weight) |
| `map`, `channel`, `mapUv`, `mapScale` | a mask texture: an image (`kit.image`) or a recipe ref (use `map: 'orm'` and channel `g` or `a` for values stored linearly; a recipe's albedo is sRGB), read on `'uv'`, `'uv2'` or `'world'` coordinates, `mapScale` meters per tile. Mask maps take the material's free `maps` slots (4 in all) |
| `facing: [from, to]`, `dir` | the surface below faces `dir` (default up, `[0, 1, 0]`): a smooth step of the cosine from `from` to `to`. `[0.5, 0.8]` tops, `[0.9, 0.75]` (reversed) steep sides. Uses the normal of the layers below, so snow settles on the bumps of the rock |
| `altitude: [from, to]` | height in meters, a smooth step (reversed for "below": `[0.6, 0.2]` = low parts) |
| `noise: { scale, range, octaves, seed }` | 3D fractal noise (0..1) of the position, a smooth step over `range`; `scale` meters per feature |
| `space` | `'world'` (default: masks continue across copies and pieces, and differ between copies) or `'object'` (they move with the object: use it for things that move) |
| `invert` | `1 - mask` |
| `wgsl` | statements that edit `m` (the mask so far): any rule. In scope: `in` (`wpos`, `lpos` object position in meters, `uv`, `uv2`, `col`), `geoN`, `b` (the surface below: `albedo`, `orm` (ao, rough, metal, height), `N`), `mat.user` (the material's params), `frame` (camera, time), and `lfbm(p, octaves, seed)`, `lnoise(p, seed)`, `lstep(a, b, x)` |

Up to 8 layers. The base texture and every layer's texture share one texture array (same size, one binding), so layers add no texture slots; each layer with weight on a pixel samples its texture once (three times for triplanar), and layers with no weight are skipped. The structure of a stack (which mask terms, mappings and normal modes) compiles once per distinct material at load; the numbers are a uniform. Check masks with the debug view `layers` (each layer's weight as a color: first red, then green, blue, yellow, magenta, cyan, orange, white) and the channels with `albedo`, `roughness` and `height` (tools.md). `games/sandbox/material-test.js` shows a splatted ground patch, a boulder with painted moss, a boulder under a thin coat of snow and a wall with mud, damp and grime. `games/sandbox/assets/blend-modes.js` shows every blend mode with a light color, a dark color and a texture (`motor view --game sandbox --asset blend-modes`).

### Surface features: anti-tiling, detail maps, parallax, baked maps

What a realistic surface needs beyond a texture, on any material (base) and, where marked, on each layer. Each is off
until asked, costs only where it runs, and compiles into the material's shader like layers do (the numbers are uniforms:
change them on the spec and call `engine.renderer.writeMaterial(material)`). `games/sandbox/surface-test.js` shows each
one beside the plain version.

```js
material: {
  name: 'meadow', texture: tex('grass'), scale: 2.5, mapping: 'world',
  antiTiling: { rotation: 180, contrast: 0.5 },                            // or true
  detail: { texture: tex('grit'), scale: 0.3, albedo: 0.35, normal: 0.6, roughness: 0.5, distance: [3, 12] },
  variation: [0.8, 1.15], variationScale: 14,                              // macro brightness drift (meters per noise unit)
  layers: [{ texture: tex('gravel'), antiTiling: true, detail: { texture: tex('grit'), scale: 0.1 }, mask: { ... } }],
}
material: { name: 'cobbles', texture: tex('cobbles'), parallax: { depth: 0.045, steps: [10, 40], distance: [8, 24], shadow: 0.8 } }
material: { name: 'rock', texture: tex('rock'), triplanar: true, bake: await kit.bake(low, high) }   // modeling.md, Baking
```

| Field | Base | Layer | Meaning |
|---|---|---|---|
| `mapping: 'world'` | yes | yes (already) | the base sampled on world x and z (exact far from the world's center, like layers' `'world'`); layers then default to `'world'` too. `scene.terrain` sets it for a layered terrain |
| `antiTiling` | yes | yes | hex tiling (Mikkelsen 2022): every point is covered by three hexagonal cells, each showing the texture at its own random offset and rotation, blended by sharpened barycentric weights and by height (taller features win), then pushed back to the texture's own contrast (a variance-preserving blend: the mean from the 1x1 mip, Heitz and Neyret 2018 without their lookup tables), so no tile repeats and the blend does not wash out. `rotation` (degrees of random turn, 180; 0 for directional textures such as planks or ripples), `sharpness` (7: higher, narrower transitions), `contrast` (0.6: how much height decides), `preserve` (1: 0 is a plain blend), `size` (1: cell size relative to the default, about a third of a tile). Planar mappings only (uv, uv2, world), not triplanar. Cost: three samples per texture instead of one |
| `detail` | yes | yes (textured layers) | a second texture of the material's array at a finer scale: `texture` (a recipe ref), `scale` (meters per tile, 0.25), `albedo` (0.5), `normal` (1), `roughness` (0.5) strengths, `distance: [full, gone]` (meters, [2, 10]). It modulates the surface under it: albedo and roughness by its luminance and roughness against its own mean (author it around mid gray), its slopes added to the normal; triplanar surfaces get a triplanar detail. Faded and skipped past `distance`. `size` (pixels, e.g. 512 or 2048) gives the detail its own texture at its own resolution, independent of the base: a 2048 base needs no 2048 detail, and a small base can carry a crisp detail (all the sized details of one material share one array at the largest `size`). Without `size` the detail is a layer of the material's array, at the base's size. `antiTiling: true` (or `{ rotation, sharpness, contrast, preserve }`, as the base's; `rotation: 0` for directional details such as fibres) samples the detail with hex tiling (random offset and turn per cell), so a fine pattern repeated many times across a close surface never shows its grid (planar mappings). Where the device has too few texture slots (fewer than 19, or 23 with the frame extras) a sized detail falls back to the shared array. Cost: one more set of samples near the camera |
| `parallax` | yes | no | parallax occlusion mapping from the height channel (orm alpha, 1 = top): the view ray is marched through the relief (`steps: [min, max]`, more at grazing angles, fewer far away), refined between the last two steps, and every later read (the base, layers, masks) uses the point it found, so stones hide the mortar behind them. `depth` (meters of relief for height 0..1, 0.03), `distance: [full, gone]` ([8, 24]), `shadow` (0.6: self-shadow of the relief toward the sun, 0 off), `shadowSteps` (8). Fades out at grazing angles and with distance (the outline itself never changes, so nothing swims at silhouettes). Planar mappings only; needs a base texture. Cost: up to `steps` height reads per pixel near the camera |
| `bake` | yes | no | maps baked from a detailed source onto this mesh's second uv set (kit.bake, modeling.md): `normal` (the source's relief in the shader's own tangent frame of that uv set: the base's tiling normal map rides on it), `occlusion` (ambient occlusion: multiplies the surface's AO after the layers, so a textured coat such as moss keeps the geometry's occlusion), `uv` ('uv2'), `strength` (1: the baked normal's slopes), `ao` (1), `space` (`'object'` when the normal map holds object-space normals, `kit.bake(..., { space: 'object' })`: it replaces the mesh's shading normals, so every level of detail shades like the bake's source and the levels are cut by geometry alone). Takes two of the four `maps` slots; a map that serves several roles (the baked occlusion also used as a layer's mask, a `maps` entry also used as a mask) is bound once, in one slot |
| `magnify` | yes | yes (all) | how a texture is read where it is magnified (closer than one texel per pixel: a hero asset seen from 20 cm): `'cubic'` (default on materials with layers or surface features, and asked for by `magnify: 'cubic'` on any material) blends to a smooth cubic B-spline filter (four bilinear taps per texture) so thin lines and edges stay smooth curves instead of the stair steps of bilinear filtering; `'linear'` keeps bilinear. It runs only on magnified pixels (from 0.85 texels per pixel down, blended in), so a scene at normal distances pays nothing. Up close, give fine structure (pores, fibres, scratches) to a `detail` with its own `size` and a small `scale` rather than raising the base's size |
| `variation`, `variationScale` | yes | no | `[darkest, brightest]` albedo multipliers from a large-scale world noise (`variationScale` meters per noise unit, 50), as on the terrain's old form. For color drift too, use a texture-less layer with a noise mask |

A material using any of these (or `layers`) is a layered material: its base, layers and detail textures share one texture
array (same size, one binding). `antiTiling` as a number on a terrain material of the old form (Terrain in scene.md) keeps
its old meaning.

### Trim sheets

One texture of horizontal strips (a plank face, a board edge, a worn bevel, end grain, a row of bolts...) shared by many assets, each face mapped to the strip it needs: how large games texture whole sets of props with one set in memory. The sheet's layout is written once and read by both sides:

```js
// games/<g>/textures/trim.js
import { trimSheet, trimWGSL } from '../../../tools/mesh/trim.js';
export const WOOD_TRIM = trimSheet({ resolution: 1024, meters: 0.6, gutter: 4, strips: [{ name: 'face', size: 6 }, { name: 'edge', size: 2 }, { name: 'bevel', size: 1 }, { name: 'end', size: 2, mode: 'scale' }] });
export const woodTrim = { params: { ... }, functions: trimWGSL(WOOD_TRIM), wgsl: `
  let b = trim(uv, TRIM_BEVEL);            // (u, v across the strip 0..1, 1 inside the strip and its gutter)
  if (b.z > 0.0) { ... }                   // paint each strip; each must tile along u
` };
// an asset
const mesh = await kit.trim.map(boards, WOOD_TRIM, { strip: (c) => (c.width < 0.008 ? 'bevel' : c.width < 0.04 ? 'edge' : 'face') });
material: { texture: kit.tex('woodTrim', {}, { module: TEX }), scale: 1 }
```

- `trimSheet({ strips, resolution, meters, gutter })`: each strip `{ name, size, mode, flip }` gets a band of the sheet's height in proportion to `size`, with `gutter` pixels between bands (painted by the nearer strip, so mips do not bleed); `meters` is the world height of the whole sheet. Returns `{ strips: [{ name, v0, v1, area, meters }] }`.
- `trimWGSL(sheet)` gives WGSL constants `TRIM_<NAME>` for the recipe's `functions`; `trim(uv, TRIM_X)` (in every GPU recipe) gives the strip's local coordinates and whether the pixel belongs to it.
- `await kit.trim.map(mesh, sheet, opts)`: splits the mesh into charts (as `kit.unwrap`, `angle` and `crease`; or `unwrap: false` to use the charts of its own uvs), turns each so its long side runs along u, and maps it onto a strip: `strip` is a name or `(chart) => name`, where `chart` has `width` and `length` (meters, across and along), `area`, `normal`, `center` and `part` (its part name); without it the narrowest strip at least as tall as the chart is chosen. `mode: 'fit'` (default) stretches the chart's width over the strip's height (bevels, edges, rails: any width shows the whole strip), `'scale'` keeps real size when the chart fits the strip (end grain, panels). u follows at the same scale, each chart from a seeded random start (`offset`, `seed`) so neighbours do not line up. `target: 'uv2'` writes the second set (a trim over a unique bake). `mesh.trimStats` counts charts per strip. Use the material with `scale: 1`.

`games/sandbox/assets/trim-bench.js` builds a bench of eased boards, all mapped to one 1024 wood sheet (`games/sandbox/textures/trim.js`): faces, edges, worn bevels and end grain.

### Texture resolution and memory

A texture set's size is the material's `textureSize` capped at twice the quality's size (`textureSize` low 512, medium
and high 1024, ultra 2048): a material may ask 2048 at medium and 4096 at ultra. Sets larger than 2048 made by one-pass
GPU recipes are generated in bands of 512 rows (scratch memory about 70 MB instead of 512 MB for a 4096 set); multi-pass
recipes at 4096 still need the whole scratch pair. Memory per set: RGBA8 albedo, normal and orm with mips is 4 x 3 bytes
per texel and layer (16 MB per layer at 1024, 64 MB at 2048, 256 MB at 4096).

`scene.rendering({ textures: { compress: true, budgetMB } })` (call it before the materials are made):

- `compress`: every recipe set made afterwards is block-compressed on the GPU (BC: albedo `bc3-rgba-unorm-srgb`, normal
  `bc5-rg-unorm` with z rebuilt, orm `bc3-rgba-unorm` with the height in the alpha), a quarter of the memory. BC is in
  every desktop browser (Chrome, Edge, Safari and Firefox on Macs and PCs); where a device lacks it (phones) sets stay
  RGBA8. The encoder is fast and good, not perfect: smooth gradients can show faint 4x4 blocks up close (sandbox terrain
  view: PSNR 46 dB against RGBA8, textures 744 to 216 MB). Off by default (quality first); turn it on when a scene needs
  many large sets (a terrain of nine 2048 layers is 580 MB uncompressed, 145 MB compressed). Image files are not
  recompressed (use KTX2, import.md).
- Per asset or material: `compress: true` (or `false`) on a material decides for that material whatever the scene says,
  and an asset's builder may return `compress: true` beside `parts` to decide for every material of the asset that does
  not say otherwise. So a hero prop can stay uncompressed in a compressed scene, or a large set of props can be compressed
  in a scene that keeps the rest exact. Mask maps, baked maps and `maps` stay uncompressed (they are data).
- Memory per asset: `motor inspect` prints `textures`, an estimate per material from the specs (sets times size,
  compression, maps; at `--texture-size`, 1024 by default); `motor view` prints `textures`, what the asset really holds on
  the GPU per material and per texture (format, size, MB; a texture shared by two materials counted once); in the page,
  `engine.assets()` gives each asset's `textureMB` and `engine.assetTextures(nameOrEntityOrAsset)` the full list.
- `budgetMB`: the most material textures may hold (default by quality: low 384, medium 1024, high 1536, ultra 3072). A
  set that would pass it is made at half the size (down to 256) with a warning naming the material: a safety net, not a
  plan; `memory().textureMB` shows where you stand.

### Levels of detail

Every mesh over 300 triangles gets simpler versions automatically, built in the worker pool at load and cached in the browser across visits (the mesh draws at full detail until they arrive; `idle()` and screenshots wait for them). Solid meshes use QEM simplification (quadric error metrics with normal, uv and color quadrics): each level halves the triangles, keeps UV seams, hard-normal edges and corners where charts meet, moves open borders only along themselves, never turns a face against its shading normals, and keeps every remaining vertex exactly as it was (normals, uvs, colors, tangents, joints and weights: skinned characters and glTF imports simplify like anything else). Levels are cut by error, not by count: each one is the most the mesh can lose within twice the previous level's error (r/1024 of its radius at first), counting both the surface and what it carries (normals, uvs, colors: a collapse that would smear a bevel's shading across a face costs about the normal's change times the distance moved), and a level is kept only when it removes a quarter of the previous one. Detailed models made of many small parts with hard edges and uv seams (furniture, machinery: the seams pin the attribute-keeping simplifier) continue past that point with seams relaxed: from an error of r/256, when the strict simplifier can go no further, positions are simplified alone, small separate pieces (pegs, screws, trims) smaller than twice the level's error are dropped, and each corner then takes, among the original vertices at its position, the one whose normal best fits its face, so hard edges stay hard (the lab chair: 10.8k, 6.9k at 1 mm, then 750, 460, 290, 140). Shading counts as much as the silhouette: a level is cut with its shading bounded the way it will be seen (a collapse may not tilt the interpolated normals over a region by more than `shading` degrees, 2, or the normal variation already there, once that region is wider than `shadingPixels`, 4, times the level's error: at the distance the level is drawn, any wedge it makes is under four pixels), and each level's shading is measured against the original (the width of the widest triangles whose normals leave the original's by more than that, over 0.2% of the area); a level's error is the larger of its geometric error and that width divided by `shadingPixels`, so a level that would show faceted wedges on a smooth curve under a grazing light (a dished seat, a hull, a cap) is drawn only from where they are under four pixels. Smooth surfaces therefore keep their levels longer, at a triangle cost; an asset that carries its shading in an object-space normal map (`bake.space: 'object'`, modeling.md, Baking) needs none of that: its levels are cut by geometry alone, every level shades from the map, and relaxed levels keep each triangle inside one uv chart so the maps stay put: a chart is a stretch of the surface continuous in every uv set (`uv` and `uv2`, so a trim sheet's strips and an atlas's charts are both respected), each triangle takes the chart that lies under most of its area (sampled on the original surface facing the same way, not the charts its corners happen to touch, which at a collapsed bevel would texture a whole face with the bevel's strip), and corners that fall outside that chart get its uvs continued from the nearest point of the chart (the lab chair at 778 triangles: 12% of its area sampled the wrong texels of the atlas before, 1% now, all at collapsed joints). Each level's error is measured against the original surface (two-sided, in meters), and the renderer draws the coarsest level whose error projects under one pixel at medium quality (low 1.7, high 0.7, ultra 0.5; twice that for shadows and reflections), per 24 m cell at its nearest point, scaled by the copies' scale. Cutout cards (alpha-tested leaves and grass) thin out instead (fewer, larger cards at 14 and 32 radii).

`lod: { ... }` sets options: `shading` (degrees, 2; 0 cuts levels by geometry alone, the default for a material whose `bake` has an object-space normal map), `shadingPixels` (4), `method` (`'qem'` default, `'cluster'`: vertex clustering, faster to build, switched at fixed multiples of the radius), `levels` (most levels, 8), `minTriangles` (no level below, 24), `maxError` (no level whose error passes this fraction of the radius, 0.25), `lockBorder` (open borders stay exactly where they are: parts that must meet another part's edge without a crack), `weights` (`{ normal: 0.5, uv: 0.05, color: 0.25 }`: how much changing each costs against geometry). See the levels with `shot --debug lod` (each level its color) or `--debug wire`, each level on its own with `view --lod all` (tools.md: judge levels at a game's field of view from the real distance, never with a long lens); `games/sandbox/geometry-test.js` shows a ladder of levels and a line of rocks switching by error.

Pixels made in code are images too: `kit.pixels({ width, height, data })` (RGBA8 bytes) gives an image ref for any slot or mask map (terrain masks: Terrain in scene.md; baked maps: modeling.md).

Image files (PNG, JPEG, WebP, KTX2) go in `albedoMap`, `normalMap`, `ormMap` (R ao, G roughness, B metallic) and `emissiveMap`, alone or over a procedural `texture` (the image replaces that output). Imported glTF/GLB models become assets with `scene.asset('media/x.glb')`. Both are in import.md.

## Custom material shaders

Any material can change how it moves, what its surface is and how it is lit, in WGSL, without touching the engine. Each hook is a list of statements that edits one variable; shadows use the same vertex hook.

```js
material: {
  name: 'flag', color: '#c0392b', doubleSided: true, params: [2.5, 0.25],           // up to 16 custom floats: mat.user[0..3].xyzw
  shader: {
    vertex: 'wp.z += sin(local.x * mat.user[0].x - t * 4.0) * mat.user[0].y;',        // edit wp (world position); local, nrm, uv, origin, t
    surface: 's.emissive = vec3f(1.0, 0.4, 0.1) * (0.5 + 0.5 * sin(t * 3.0));',       // edit s: albedo, N, rough, metal, ao, translucency, emissive
    color: 'col = floor(col * 4.0) / 4.0;',                                           // edit col: lit color before fog (toon, rim, hologram)
    functions: 'fn myHelper(x: f32) -> f32 { return x * x; }',
  },
}
```

In scope of each hook: `vertex` edits `wp` (world position after wind) and reads `local`, `nrm`, `uv`, `origin` (the instance's position), `t` (time, s); `surface` edits `s` (`albedo`, `N`, `rough`, `metal`, `ao`, `translucency`, `emissive`, `specular`, `sheen`, `sheenRough`, `transmit`) and reads `wpos`, `uv`, `nrm`, `t`, `uv2`; `color` edits `col` (lit color before fog) and reads `s`, `wpos`, `uv`, `t`, `uv2`. `uv2` is the mesh's second uv set (zero when it has none). Engine data is `frame.*` (camPos, sunDir, sunColor, time in `frame.camPos.w`, wind; every field in internals.md, Shader data) and the material's own uniform `mat.*`:

| Field | Meaning |
|---|---|
| `mat.color` | rgb tint (linear), a: alpha test threshold |
| `mat.pbr` | x roughness multiplier, y metallic, z normal strength, w uv scale (tiles per meter) |
| `mat.extra` | x triplanar, y wind, z translucency, w max draw distance (0: unlimited) |
| `mat.emissive` | rgb emissive, w: has a texture |
| `mat.layers`, `mat.terrain` | terrain: tiles per meter of each layer; x, y brightness variation range (equal: off), z its frequency (1/m), w anti-tiling mix |
| `mat.flags` | x has an emissive map, y normal map green sign (-1: image normal maps with green up; the engine's convention is green along +v), z two-channel normal map (z rebuilt), w texture arrays loaded |
| `mat.glass` | x opacity, y transmission, z index of refraction, w thickness (m) |
| `mat.shading` | x specular (0.5: 4% reflectance), y sheen roughness, z receives decals, w ground (grass grows on it) |
| `mat.sheen`, `mat.transmit` | rgb sheen color times its amount; rgb tint of light through translucent surfaces |
| `mat.user[0..3]` | the 16 `params` floats |

Extra textures: `maps: [ref, ...]` (up to 4) binds textures the hooks sample as `userTex0..3` with `matSampler`: `textureSample(userTex0, matSampler, uv2)`. Each ref is an image (`kit.image('media/mask.png', { srgb })`, import.md) or a texture recipe reference (`kit.tex(...)`) with optional `map: 'albedo' | 'normal' | 'orm'` (which output of the recipe, default albedo) and `srgb: true` to decode it as color (default linear data, right for masks). Unused slots read white. `games/sandbox/layout-test.js` uses a uv2 decal, a fourth param vector and tangents. Change `params` at runtime by editing the material spec and calling `engine.renderer.writeMaterial(material)`. Each distinct shader is compiled once; keep the number of different shaders small.

## Procedural textures

A texture set is albedo (with alpha), normal, and ao/rough/metal with height in the fourth channel, with mips. Each roughness mip carries the bumps its normal mip averages away (Toksvig: the spread of the four finer normals is added to their roughness, as GGX alpha squared), so a glossy surface with fine relief turns satin with distance as it does in reality instead of turning into a mirror; and the shading widens the roughness wherever the final normal changes faster than a pixel can resolve (geometric specular antialiasing, Tokuyoshi and Kaplanyan 2019), so fine normal detail and tight curves do not sparkle or glare. A material's own roughness is still what it reads at close range: judge it there. Every surface of a game is a recipe the game writes in `games/<g>/textures/<file>.js` and uses with `kit.tex('myRecipe', params, { module: '/games/<g>/textures/<file>.js', seed })`; the engine provides the toolkits and only two recipes of its own: `solid` (color, rough, metal, noise) and `waterNormal` (used by water). A recipe is one of two forms, chosen per recipe; a module may mix them.

**GPU recipes (the default choice):** an exported object whose WGSL runs once per pixel on the GPU at load, straight into the material's textures: a 1024 set takes a few milliseconds, so the first visit does not wait for textures (the sandbox loads in about 6 s instead of 10, the stress scene in 3 s instead of 15).

```js
export const moss = {
  params: { color: '#3f5a24', dry: '#8a8a46', dryAmount: 0.3 },   // defaults; '#hex' -> vec3f linear, number/boolean -> f32, [a, b(, c, d)] -> vecN
  normalStrength: 2,                                               // or (params) => number
  ao: 1,                                                           // cavity darkening from the height (TexCanvas.autoAO), radius aoRadius px (3)
  wgsl: /* wgsl */ `
    let n = fbm(uv, vec2f(8.0), 5, 0.5, 0) * 0.5 + 0.5;            // freq in tiles per texture: integers tile
    let w = warp(uv, vec2f(3.0), 0.05, 1);
    let cells = worley(w, vec2f(6.0), 2, 1.0);                     // vec3f(f1, f2, id)
    out.color = mix(p.color, p.dry, sstep(1.0 - p.dryAmount, 1.0, n)) * (0.7 + n * 0.4);
    out.height = n; out.rough = 0.9;                               // also out.ao, out.metal, out.alpha
  `,
};
```

In scope: `uv` (pixel centers, 0..1), `px` (integer pixel), `p` (the params, defaults merged with the material's), `out` (the texel: `color` linear rgb, `height`, `rough`, `ao`, `metal`, `alpha`; defaults gray 0.5, 0, 0.8, 1, 0, 1). The toolkit (`tools/texture/wgsl.js`) mirrors the JS one call for call: `noise(uv, freq, s)`, `fbm(uv, freq, octaves, gain, s)`, `ridged(...)`, `worley(uv, freq, s, jitter)`, `warp(uv, freq, amount, s)`, `sstep(a, b, x)` (a smooth step that also runs downwards), `hex(0xrrggbbu)` (a constant color, linear), `var r = rngStart(); rand(&r)` (the seeded sequence of `t.rng`, same numbers), `hash(i, j)` (a random number per integer cell), `PI`, `TAU`, and the raw `noise2`, `fbm2`, `ridged2`, `worley2` with explicit periods. `s` is an extra seed; the texture's `seed` is mixed in as in JS, so seeds vary a recipe. `functions` adds WGSL helpers. `passes: ['statements', ...]` adds passes that read the previous one with `src(px + vec2i(dx, dy))` or `srcUV(uv)` (bilinear), both wrapping: blurs, edge wear from height, cell outlines that need neighbours. Unknown param keys are warned with the closest name; WGSL errors fail the material with the offending line (in `info().errors`, CLI exit 1).

Same params and seed, same texture: the integer hashes, gradient tables and octave seeds are those of `tools/noise.js`, and the set is baked and mipped with `TexCanvas`'s arithmetic, so a GPU recipe ported from a JS one gives the same bytes (one 8-bit step at most, from float rounding; `motor texture --compare` measures it). GPU sets are made again on every visit (faster than reading them from the cache) and shared by materials whose texture refs are equal.

**Solid recipes (3D, baked over the mesh):** a GPU recipe with `solid: true` is a function of the 3D point, not of the
texture coordinate: its WGSL reads `pos` (the surface point in the asset's space, meters), `nrm` (the surface normal
there), `col` (the mesh's vertex color there, vec4f: per-part data such as a grain axis or a pith point; give the material `vertexColor: 'data'` so it does not tint) and `inside` (1 on the mesh, 0 in the padding between charts), as well as `uv`, `p` and `out` as usual. It is
evaluated once per texel of the mesh's own atlas (each texel knows the 3D point it covers: the mesh is drawn in uv space
on the GPU, and the gaps between charts are filled from the nearest chart so mips and filtering never bleed), so a
pattern runs on across every edge and corner as it does through a real solid: wood grain around the bevel of a rail,
rings on the end grain that match the long grain beside them, veins through a block of marble, rust that spreads over a
seam. Use it on an asset's material:

```js
const mesh = await kit.unwrap(body, { layout: 'atlas', target: 'uv2', resolution: 1024 });
material: { mapping: 'uv2', scale: 1, textureSize: 1024, texture: kit.tex('oakSolid', {}, { module: TEX, solid: 'uv2' }) }
```

`solid: 'uv2'` (or `'uv'` when the mesh's first set is an atlas) names the uv set the set is baked over; the material
reads it with `mapping: 'uv2'` (a layer with `mapping: 'uv2'` works the same; a `detail` on a `uv2` base still tiles on
the first uv set, in meters). The set belongs to that mesh: another mesh with the same material gets its own bake. The
normal map comes from the slope of `out.height` in meters along the surface: `relief` (meters of relief for height 0..1,
0.001; a number or `(params) => number`) sets its strength, and `ao` from the height does not apply (write `out.ao`).
3D toolkit, non-repeating (positions are meters): `noise3(p, freq, s)` (-1..1), `fbm3(p, freq, octaves, gain, s)`,
`ridged3(...)`, `worley3(p, freq, s, jitter)` (`vec3f(f1, f2, id)`), `warp3(p, freq, amount, s)`, and `triw(nrm, sharp)`
(triplanar weights, for a 2D pattern projected from three axes: `pos.zy`, `pos.xz`, `pos.xy` blended by them). The
resolution is the atlas's: a texel covers (atlas size in meters) / `textureSize`, so give a hero asset 2048 or more, or
add a `detail`. GPU only; `motor texture` cannot show one (it needs a mesh): use `motor view` on the asset.
`games/sandbox/assets/solid-block.js` puts `solidWood` (`games/sandbox/textures/solid.js`) on a bevelled block and a post.

A material can also compute a 3D pattern per pixel at draw time, with no texture: `shader.surface` and layer masks
(`wgsl`) read the object position (`in.lpos`, `wpos`). That costs every frame and aliases far away; baking is the default.

**JS recipes (fallback):** a function `(t, params) => void` that fills a `TexCanvas` (`tools/texture/canvas.js`) in the worker pool; results are cached in IndexedDB (keyed by the recipe module's source and every module it imports, so editing a helper regenerates; least recently used sets beyond 512 MB are dropped; `?cache=0` bypasses every persistent cache and `engine.clearCaches()` empties them) and a 256 preview shows while the full size is made. Use it for what a per-pixel shader cannot express well: algorithms that work on the whole image in sequence (flood fills, erosion, placing stamps that depend on earlier ones). It is about a hundred times slower than the GPU on first visit.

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

Helpers on `t`: `color(hex)`, `mix(a, b, t)`, `ramp([[t, hex]...], x)`, `noise`, `fbm`, `ridged`, `worley` (returns `{ f1, f2, id }`), `warp(u, v, { freq, amount })`, `rng`, `autoAO(strength)`, `normalStrength`. Keep recipes O(pixels × small constant).

Judge a texture with `motor texture --game <g> --recipe <name>` (tools.md): every channel, a 3x3 tiling, the mips, and numbers (channel ranges, seam, repetition); `--lit` renders it on a floor, a sphere and a box. In a scene, the debug views `albedo`, `roughness`, `metallic`, `occlusion`, `height`, `mip`, `texel` and `tiling` show what each surface really gets (tools.md, Debug views). `games/sandbox/textures/surfaces.js` has GPU recipes for grass, rock, bark, planks, plaster, metal, leaves and end grain; `surfaces-cpu.js` the same recipes in JS.

## Making things look good

- Bevel hard edges (`box(..., { radius })`): razor-sharp corners look fake.
- Real scale, real proportions: a door is 2 m, a step 18 cm, a table 75 cm.
- Break symmetry and repetition: vary seeds, rotate, scale, tilt slightly, add wear and small props.
- Vertex `colorize` for cheap ambient occlusion: darker at the base and inside crevices.
- Foliage: alpha-tested cards + `translucency` (0.6..0.9 for thin leaves, with `translucencyColor`) + `wind`; normals pointing out of the crown (see `games/sandbox/foliage-test.js`). Far trees: `scene.impostor(asset)`; dense grass: `scene.grass` (rendering.md). Stains, puddles, litter, footprints: `scene.decal` with the game's recipes.
- More in `agents/knowledge/art-direction.md`.
