# Modeling: shapes from distances, booleans, automatic uvs, baking, inspection

Everything in a game is modeled in code. Beyond the primitives and mesh methods (assets.md), the kit has four tools for modeling anything with quality and seeing each step: signed distance modeling (`kit.sdf`) for organic and blended forms, booleans on meshes (`kit.csg`) for hard surfaces and architecture, automatic uvs (`kit.unwrap`) so texture recipes and baked maps land without stretching, and inspection (`kit.inspect`, `motor inspect`, `motor view --inspect`) to know what is wrong before anyone looks. Their results are ordinary kit meshes: automatic levels of detail, colliders, materials and recipes work on them as on any other.

The heavy steps (meshing a shape, a boolean, an unwrap) are `await`ed: in the browser they run in the worker pool, several at once, and are cached across visits by their inputs and the code they run (IndexedDB `motor-meshes`), so a scene of modeled assets loads fast the second time and never blocks the main thread; in Node (`motor inspect`) they run inline. Same inputs, same mesh, everywhere: there is no randomness and no GPU in them.

## Signed distance modeling (`kit.sdf`)

A shape is a small tree: primitives, booleans with smooth or chamfered blends, domain operations, displacement, colors and regions. It is meshed when you ask for it.

```js
export async function build({ seed = 1 } = {}, kit) {
  const { sdf } = kit;
  const trunk = sdf.cone(0.42, 0.36, 1).move(0, 0.4, 0);
  const roots = [0, 1, 2, 3, 4].map((i) => { const a = i * 1.26; return sdf.roundCone([Math.cos(a) * 0.2, 0.3, Math.sin(a) * 0.2], [Math.cos(a) * 0.9, 0, Math.sin(a) * 0.9], 0.15, 0.04); });
  const shape = trunk.union(...roots, 0.2)                       // smooth union, 20 cm blend
    .displace({ amount: 0.014, frequency: 6, octaves: 3, seed })  // bark relief
    .intersect(sdf.plane([0.1, 1, 0], 0.8).region('cut'))         // a saw cut: its own region (material)
    .intersect(sdf.plane([0, -1, 0], 0.08));                      // nothing below the ground
  const { default: bark, cut } = await kit.sdf.regions(shape, { voxel: 0.012 });
  return { parts: [
    { mesh: await kit.unwrap(bark), material: { name: 'bark', texture: kit.tex('bark', {}, { module: TEX }), scale: 0.7 } },
    { mesh: await kit.unwrap(cut), material: { name: 'end grain', texture: kit.tex('endGrain', {}, { module: TEX }) } },
  ] };
}
```

**Primitives** (all centered on the origin; place them with `move`): `sphere(r)`, `box(w, h, d, { radius })` (full size; `radius` rounds the edges inside that size), `ellipsoid(rx, ry, rz)`, `cylinder(r, h, { radius })` (axis Y), `capsule(a, b, r)`, `roundCone(a, b, r1, r2)` (a capsule with two radii: limbs, horns, roots), `cone(r1, r2, h)` (capped, axis Y), `torus(R, r)` (in XZ), `plane(normal, offset)` (a half-space, inside where `dot(p, normal) < offset`: cuts and trims), `extrude(polygon, depth, { radius })` (a 2D polygon in XY along Z: profiles, arches, letters), `revolve(profile)` (a 2D `[r, y]` polygon around Y: vases, columns, wheels), `fromMesh(mesh)` (any closed kit mesh as a distance: smooth-blend it with shapes, or boolean it robustly), and `custom(body, { params, bounds, lipschitz })` (your own distance function as JS source using `x, y, z, p`). Shapes are immutable data: every method returns a new shape, and `shape.toJSON()` / `sdf.fromJSON(node)` carry one to a worker or a file.

**Booleans**: `a.union(b, c, ...)`, `a.subtract(b, ...)`, `a.intersect(b, ...)`; a last number blends them (smooth radius in meters: a fillet), or `{ blend, chamfer: true }` (a 45 degree bevel instead). Also `sdf.union(...)` and friends. Smooth blends always give a closed, valid surface, at any number of shapes.

**Domain operations**: `move(x, y, z)`, `rotate(x, y, z)` (degrees, the kit's order), `scale(s)` (uniform), `mirror('x' | 'xz' ...)` (symmetry: the positive half copied), `repeat(spacing, count)` (a grid of copies, each must fit its cell), `repeatPolar(n)` (copies around Y: petals, bolts, columns), `twist(radPerMeter)`, `bend(radPerMeter)` (as `mesh.bend`), `elongate(x, y, z)` (stretch by inserting a straight middle), `round(r)` (grow outward), `shell(thickness)` (hollow), `displace({ amount, frequency, octaves, seed, lacunarity, gain, ridged })` (fractal noise, meters and cycles per meter) or `displace({ body, params, amount })` (your own JS).

**Color and regions**: `shape.color('#rrggbb')` paints a vertex color (multiplied with the material, so a white material shows it as is; smooth unions blend colors), `shape.region('name')` makes that part of the surface its own mesh: `await kit.sdf.regions(shape, opts)` returns `{ default, name, ... }`, one mesh per region, ready for one material each, meeting without a crack. Subtract and intersect show the cutter's color or region on the faces it cut only when the cutter has one (a styled cut face, like end grain); otherwise the cut keeps the base's.

**Meshing** (`await kit.sdf.mesh(shape, opts)` gives one Mesh, `kit.sdf.regions` one per region; `mesh.stats` has cells, evaluations, triangles and milliseconds): dual contouring on a sparse grid. `voxel` (meters, default the largest size / 128) is the smallest feature it can represent: thinner than two voxels is lost or breaks up; `sharp` (default true: creases and corners stay sharp where the shape has them; false: everything smooth); `crease` (degrees, default 40: faces meeting at more get split normals, a hard edge); `simplify` (error tolerance in meters, default a quarter voxel: QEM makes the density adaptive, so flat areas get large triangles and curves keep theirs; `false` keeps every cell); `normals` (degrees, default 3: how far simplification may let the shading normals drift from the true surface, so a shallow curve such as a dished seat keeps enough triangles to shade as one smooth sheen under a grazing light instead of wedge-shaped facets; it also keeps painted colors crisp; `false` bounds only the position: right when the asset bakes its shading into an object-space normal map from a denser version, Baking below); `normalsSize` (voxels, default 4: the normal bound applies where a drift would spread over a region wider than this, where a wedge would show, so fine displaced relief simplifies while smooth curves stay smooth; painted color borders stay bounded everywhere: stump 16.8k triangles with the bound everywhere, 5.6k at 4, 1.8k with none; mushroom, mostly color borders, 10.3k, 9.7k, 4k; the chair seat 3.6k, 2.4k, 1.3k; `Infinity` bounds everywhere); `bounds` (`[[min], [max]]` when the shape cannot tell, e.g. `custom` without bounds). The result is closed and manifold, with normals from the distance gradient. Cost grows with the surface area in voxels and with the work per evaluation (noise displacement and `fromMesh` are the slow ones): the sandbox stump (1.6 x 0.9 x 1.7 m at 12 mm, noise displacement, five roots) takes about 1.5 s in a worker, a smooth blend of a sphere and a box at 15 mm about 0.3 s; cached visits take none.

**Tips**: build big forms first and blend them (`union(..., 0.1)`), then cut (`intersect` with planes for flat bases and saw cuts), then add relief (`displace`) last; keep displacement amplitude under a few voxels and frequency under a cycle per four voxels, or it aliases; give thin parts at least two voxels; mesh at the size the object is seen at and let automatic LOD do the far views.

## Booleans on meshes (`kit.csg`)

`await kit.csg.subtract(wall, door, window, ...)`, `kit.csg.union(a, b, ...)`, `kit.csg.intersect(a, b, ...)` cut kit meshes with exact planes (BSP trees): flat faces stay flat, sizes stay exact, hard edges stay hard, and every attribute of both inputs (uvs, normals, colors, tangents, uv2) is kept and interpolated where a face is cut. Cuts are cleaned so the result is a good mesh: T-junctions closed (closed inputs give a closed result), identical vertices welded, coplanar fragments merged and thin triangles flipped into better ones. A last `{ split: true }` returns `{ a, b }`: the faces that came from the first mesh and the faces the cutters made (window reveals, a door's jambs) as two meshes that still meet exactly, for two materials.

Use mesh booleans for hard surfaces and architecture: doors and windows cut into walls, frames, notches, chamfers (subtract a box turned 45 degrees along an edge), sockets, recesses. Inputs must be closed (kit primitives with caps are). Where two curved meshes cross at shallow angles (two spheres), the cut lines of the two sides can disagree and leave a crack; the kit warns when a closed input gives an open result. For those, and whenever a fillet should join the parts, use distances instead: `kit.sdf.fromMesh(a).subtract(kit.sdf.fromMesh(b))` (or with a blend radius) is always closed, at the price of the inputs' uvs (unwrap the result) and a denser mesh on curves.

## Automatic uvs (`kit.unwrap`)

`await kit.unwrap(mesh, opts)` returns a new mesh with uvs made for it: faces grouped into charts (a face joins while its normal stays within `angle` degrees of the chart's, default 60; edges sharper than `crease`, default 50, always cut), each chart flattened (projected on its plane, then relaxed by least squares conformal maps when it is curved, keeping the projection when that would fold), and scaled to its true size. Seams split vertices; every other attribute is kept (tangents are recomputed when the uvs they follow change).

- `layout: 'tile'` (default): uvs in meters (`density`: uv units per meter, default 1), like every kit primitive, so the material's `scale` (meters per tile) sets the texture size and repeating recipes land at the world's scale. Charts are aligned with the world: walls keep their courses horizontal and their up direction up; floors run along X. Charts overlap in uv space, which is what repeating textures want.
- `layout: 'atlas'`: charts packed without overlap in the unit square at one texel density (by their real shape, not their boxes: each chart is rasterized with its padding and placed lowest-first in one of two orientations, so small charts fill the gaps of large ones; the lab chair fills 61% of the square where boxes on shelves gave 52%, a stump 51% against 37%; a few hundred ms for hundreds of charts), for unique or baked maps (AO, lightmaps, decals, hand-placed detail): `resolution` (pixels, default 1024) and `padding` (pixels between charts, default 4), or `texelsPerMeter` for a fixed density. `target: 'uv2'` writes the second uv set and keeps the first, so a mesh can tile a recipe in `uv` and carry an atlas in `uv2` (read it in a custom shader, assets.md).

`mesh.unwrapStats` reports charts, how many were relaxed, the density and, for atlases, the fill and the `padding` used. At a low `resolution` many small charts cannot keep 4 pixels each around them: the packer then rasterizes on single texels and, if needed, lowers the padding toward 1 pixel, keeping whichever fits the charts largest (the chair's 342 charts: 0.61 filled at 256, 0.35 at 128); when even 1 pixel cannot fit them it fails with that message (raise `resolution`, or join charts with a larger `angle` or `crease`).

## Baking (`kit.bake`)

Model the detail, keep the mesh light: `await kit.bake(low, high, opts)` projects a detailed source onto a cheap mesh's
uvs and returns maps for its material's `bake` field (assets.md, Surface features), where they combine with the
material's tiling texture (the tiling normal rides on the baked relief; the baked occlusion multiplies its AO).

```js
const form = kit.sdf.ellipsoid(0.62, 0.5, 0.55).intersect(kit.sdf.plane([0.3, 1, 0.2], 0.36)).displace({ amount: 0.05, frequency: 1.6, octaves: 2 });
const detailed = form.displace({ amount: 0.03, frequency: 5, octaves: 4 }).displace({ amount: 0.012, frequency: 18, ridged: true });
const low = await kit.unwrap(await kit.sdf.mesh(form, { voxel: 0.1 }), { layout: 'atlas', target: 'uv2' });   // a few hundred triangles
const baked = await kit.bake(low, detailed, { size: 512, distance: 0.05 });     // or a dense Mesh as the source
return { mesh: low, material: { name: 'rock', texture: tex('rock'), triplanar: true, bake: baked } };
```

- `low`: the mesh that will be drawn, with a non-overlapping uv set for the maps (`uv2` from `kit.unwrap(..., { layout:
  'atlas', target: 'uv2' })` keeps its tiling `uv`; `uv: 'uv'` bakes on the first set instead). Its smooth normals
  matter: the cage follows them.
- `high`: a dense `Mesh` (or mesh data) or a `kit.sdf` shape (sampled exactly, no meshing). Make the low mesh from the
  same large form (the SDF without its fine displacement meshed coarse, or a smooth version simplified): simplifying the
  detailed mesh itself stops early, because QEM will not turn faces against the bumps' shading normals.
- opts: `size` (512), `distance` (the cage: how far outside and inside the low surface the source is searched first, meters;
  default 2% of the mesh's diagonal), `maxDistance` (4 x `distance`: a texel whose ray misses is searched again with the
  cage doubled up to this, then by the nearest point of the source within it, so thin parts and deep corners still get
  the right normal; `nearest: false` turns that last step off), `ao` (true), `aoSamples` (24 hemisphere rays from a mesh
  source; a signed distance source samples distances along the normal instead), `aoDistance` (8% of the diagonal),
  `denoise` (on for a mesh source below 256 rays: an edge-aware filter in texture space that averages each texel's occlusion only with
  texels whose point on the source is near and faces the same way, so it never bleeds across parts or creases;
  `denoiseRadius` in texels, from the ray count), `padding` (4 texels of fill around each chart, so mips do not bleed),
  `seed`, `space` (`'tangent'` default; `'object'`: the source's normals in the mesh's own space, below).
- Returns `{ normal, occlusion, uv, space, stats }`: `normal` is tangent-space in the frame the shader builds from that uv
  set's gradients (no stored tangents needed; mirrored charts are fine), or with `space: 'object'` the source's normal itself
  in object space, `occlusion` holds AO in red and the height
  (0.5 on the low surface, 1 at +distance) in alpha; `stats` has texels, hits, `recovered` (found by the wider cage or the
  nearest point), missed, coverage, `denoised`, `tiles` and ms.

**Shading that holds at every distance (`space: 'object'`).** A tangent-space map adds relief to the frame of the mesh's
own interpolated normals, so it inherits their errors: where simplification (the mesher's, or the automatic levels of
detail) leaves large triangles on a gentle curve, their interpolated normals shade in wedges under a grazing light and the
map cannot hide it. An object-space map replaces the shading normal with the source's, read through the instance's
transform, so the mesh only has to carry the silhouette: every level of detail shades exactly like the dense source, and
the levels are cut by geometry alone. Pass the result as the material's `bake` (`bake: { normal, occlusion, uv: 'uv2',
space: 'object' }`). Bake it from a denser version of the same asset (an SDF meshed with `normals: 1`, or unsimplified)
onto the one you draw (meshed with `normals: false`): the drawn mesh goes back to the triangle count of its silhouette.
The map must be fine enough for the smallest edge the asset shows (a bevel two texels wide reads soft): `lab/chair/textured.js`
bakes 1024 over its atlas (5.6 MB, uncompressed like every baked map), its seat meshed at 1.3k triangles instead of 3.6k, and
the whole chair draws 9.8k, 7k, 778, 428, 274, 138 triangles per level with the seat's sheen intact on every one. The map
follows the instance's rotation, scale and mirroring, not skinning: on a skinned mesh use tangent space.

It runs in the worker pool, split in bands of rows baked at once by every worker, then joined, denoised and padded, and
is cached across visits (keyed by both meshes and the options); the result does not depend on how it was split. The sandbox
rock (512, SDF source) takes about 1.6 s once; `lab/chair/baked.js` bakes the 10.8k chair onto its 750-triangle level
(512, 16 rays, denoised) in about 3 s on 8 workers. Against a 256-ray reference the occlusion error is 8.8 levels raw
at 16 rays, 6.5 denoised, 4.6 raw at 64: denoised 16 rays is the default choice. A mesh source costs about a
microsecond per ray per worker. Look at the
result with `--debug normals` beside the dense version, as in `games/sandbox/surface-test.js` (BAKE_VIEW).

## Stylized low-poly characters: reference, loft, mirror, facets, colors, weights

Faceted characters (the "low-poly" look: large flat planes, one color per plane, a clear silhouette) are made the way a modeler makes them: trace the reference at true scale, block the forms out as cages of rings, mirror the half, then cut the surface into deliberate planes and paint them. Decimating a smooth sculpt (`kit.sdf.mesh` then `simplify`) does not give that look: the simplifier puts its planes wherever the error is smallest, so they come out as small, random wedges with slivers between them. The tools below are general (creatures, props, rocks and architecture use them too) and are all plain kit meshes.

**1. Measure the reference.** `node cli/motor.mjs measure --image design/<g>/refs/hero.png --height 1.75 --rows 24` finds the silhouette (the background is read from the image's borders, a gradient included, or from its alpha; `--background '#rrggbb'` or `--tolerance 30` when it guesses wrong; `--crop x,y,w,h` for one view of a turnaround sheet) and prints, at the height you give the figure, its width, its left and right edge and the separate spans per height row (legs, arms apart from the body) in meters from the ground and the centerline (`--center px` to set the centerline; default the middle of the silhouette), plus an image with the mask and the rows drawn, to check what it found. Build to those numbers. The same is `await kit.reference.measure(path, { height, rows, crop, background, tolerance })` in a builder (PNG only in Node; any format in the browser): use it while authoring and paste the numbers, so the game does not load the reference.

**2. Compare against the reference while you model.** `motor view --asset hero --reference '{"image":"design/<g>/refs/hero.png","view":"front"}'` draws, orthographic and at true scale, four cells: the reference alone, the model, the reference over the model (50%) and both outlines (black where both are, blue model only, red reference only). The reference is scaled so its silhouette is as tall as the asset (`height` in meters to give its real height instead), its feet stand on the asset's ground (`ground`), and its silhouette's middle is on the asset's center (`centerX` in image pixels to give the centerline, `offset: [dx, dy]` in meters to nudge). Give a list for several views (`[{ "view": "front", ... }, { "view": "side", "crop": [x, y, w, h], "flip": true }]`; `flip` mirrors an image whose character faces the other way: in the `side` view the model's front points left). `modes` picks the cells (`ref`, `model`, `over`, `silhouette`), `opacity` the overlay. The summary gives each silhouette compare as numbers: `iou` (1 is a perfect match), the share of the outline that is model only and reference only, and per height band the filled width of both and their difference in meters, bottom up: the list of what to widen and what to slim, in order. Dashed lines mark the ground and the reference's top. Any named view can be orthographic too (`--views ortho-front,ortho-side,ortho-back,ortho-top`, or `--ortho` for every named view), and `--silhouette` draws every view as a black outline on white, the test of a readable silhouette.

**3. Block out with ring cages (`kit.loft`).** A loft is box modeling written as data: a list of rings along a path, each a cross-section with its own size, shape, rotation and offset, joined into quads, capped at the ends. It gives a clean, light, symmetric cage you control vertex by vertex, where an SDF gives a dense surface you do not.

```js
const arm = kit.loft({
  sides: 6, phase: 30,                                   // default ring: a hexagon, first corner at 30 degrees
  rings: [                                               // at: center (m); scale: radius or [x, y]; rotate: degrees around the path
    { at: [0.06, 1.38, 0], scale: [0.06, 0.065], color: '#b8452f' },
    { at: [0.12, 1.1, 0.01], scale: 0.045, color: '#e2a57c' },
    { at: [0.13, 0.84, 0.045], scale: [0.042, 0.05], rotate: 20, offset: [0, 0.005], color: '#e2a57c' },
  ],
  caps: { start: true, end: 0.02 },                      // true: a flat cap; a number: a point cap that far along the path
  mirror: 'x',                                           // the other arm, mirrored across x = 0
  subdivide: 0,                                          // 1: one Catmull-Clark level (rounder, 4x the faces)
});
const torso = kit.loft({ shape: kit.loft.arc(5), open: true, mirror: 'x', rings: [...] });   // a half ring from back to front, mirrored and welded on the centerline
```

- Each ring lies across the path: its local x follows `side` (default world X, carried along the path without twist; give `side` on a ring, or `normal` to tilt its plane), local y is the other axis; for a path going up, local x is the character's right and y its front. `shape`: a number of sides, or your own 2D points (CCW) such as `kit.loft.ngon(8, { phase })`, `kit.loft.rect(w, h, { bevel })`, `kit.loft.arc(n, { from, to })`; every ring has the same count. `radii: [...]` scales single points of a ring (pull one corner out: a knuckle, a shoulder blade).
- `open: true` leaves the ring open (a half ring whose ends lie on the mirror plane); with `mirror` the two halves are welded on the centerline (`seam`, default 1 mm: points closer than that are put on the plane), so the result is one closed surface.
- `snap: { shape, amount, iterations }` moves every point onto a `kit.sdf` shape along its gradient after subdividing (`amount` 0..1: part of the way): a cage that keeps its topology and takes the sculpt's form; a shape painted with `.color()` gives the points its colors.
- `shading`: `'flat'` (default, faceted), `'smooth'` or `'crease'` (with `crease`, degrees). Colors per ring (`color`, or one `color` for all) paint the band of faces from that ring to the next, one flat color per face (`colors: 'blend'` blends them along the path instead; a snapped shape's own colors win); they are vertex colors, multiplied with the material. The mesh has no uvs: `kit.unwrap` it for textures. `mesh.cage` tells the size of the cage.

**4. Mirror a half (`mesh.mirror`).** `mesh.mirror('x', { at: 0, keep: '+', clip: true, weld: 1e-4, seam: 'auto' })` cuts the mesh on the plane (triangles across it are clipped, every attribute interpolated; the other side is dropped), copies the kept half mirrored (normals and tangents mirrored, winding reversed) and welds the two along the seam, so a model built as a half becomes one closed mesh. `seam: 'smooth'` makes the seam's normals lie in the plane, for smooth shading across it; `'auto'` welds only where the normals already agree (flat faces meeting at the seam keep their crease).

**5. Cut it into planes (`kit.facet`).** `await kit.facet(mesh, { facets: 90 })` groups the surface into that many nearly planar regions (Variational Shape Approximation, Cohen-Steiner, Alliez and Desbrun 2004: each region is fitted with a plane, faces are flooded to the region whose plane they fit best, repeated until stable) and rebuilds each region as one flat polygon: corners where three regions meet sit where their planes cross, the borders between regions are straightened (kept where they bend more than `chord`, 0.12 of their length), and each polygon is triangulated without slivers. The result has a few hundred triangles of large deliberate facets, closed when the input was closed, one color per facet (the region's average: `colors: 'vertex'` keeps the source's), flat normals. Feed it a dense surface (an SDF meshed with `simplify: false`; above `input`, 30000 triangles, it is first reduced to that), or a loft with `subdivide`.
  - `facets`: the count for the whole mesh, or per named part (`{ head: 60, nose: 8 }`, parts from `mesh.named` or a merge of named meshes; facets never cross parts). `featureWeight` (1): how strongly region borders follow creases; `sharp` (degrees): edges sharper than this always separate regions; `colorWeight` (4): how strongly a change of painted color separates regions (a beard against skin), 0 to ignore color; `iterations` (12).
  - `mesh.facetStats`: facets, input and output triangles, `anchors` (corners), `split` and `fallbacks` (regions too curved for one plane: split, or kept as their own faces reduced on a fixed border), `repaired` (fins removed and tiny holes closed), `slivers` (triangles under 5% as tall as long), ms. It runs in the worker pool and is cached like every modeling job: a 100k-triangle head reduced to 30k and cut into 90 facets takes about 3 s once.
  - More facets keep more form (60 to 150 for a stylized head, 8 to 20 for a nose or a hand); fewer give a bolder look. Separate parts get separate facet counts: model the nose, the ears, the hair as their own meshes when they should keep their own planes.

**6. Paint and vary the facets.** `mesh.paintFaces((center, normal, triangle, part) => color | name | null, { palette })` paints each triangle by a rule (a height band, a side, a region, a part), `null` keeps it; colors are `'#rrggbb'` or a `palette` name. `mesh.jitterColors({ amount: 0.06, hue: 0.015, saturation: 0.05, seed, by: 'facet' })` gives each flat facet (adjacent coplanar triangles of one color: `mesh.facets({ angle })` lists them) its own small shift in value, hue and saturation, the hand-painted variation of the style, the same for the same seed. Both split the mesh so every triangle has its own vertices (`mesh.splitFaces()`).

**7. Weights that do not bleed (`kit.skinWeights`).** `await kit.skinWeights(mesh, skeleton, { voxel, blend, falloff, smooth, only, exclude })` binds by the distance from each vertex to each bone measured inside the body (the mesh is voxelized, the inside filled by winding, and distances run through filled voxels only), so a leg never takes weight from the other leg, an arm from the torso it hangs beside, a finger from its neighbor: the path between them leaves the body. `voxel` (default the largest size / 160) must be smaller than the narrowest gap that should stay apart; `blend` and `falloff` (2) shape how far past the nearest bone the others share a vertex, as in `kit.autoWeights`; `smooth` averages the weights over the surface that many times (default 0); parts too thin to fill (a sheet, a strap) bind through their surface. It runs in the worker pool (sandbox legs, 3 bones, about 0.5 s). `kit.autoWeights` stays for rigid or simple shapes; it takes a `weight` function, which this cannot.

`games/sandbox/assets/loft-arm.js` (lofted arm and mirrored half torso; `subdivide`, `snap`), `facet-head.js` (`mode: 'facet' | 'decimate' | 'dense'`: the same SDF head cut into facets and decimated) and `skin-legs.js` (`weights: 'voxel' | 'auto'`, posed so the bleeding shows) show each tool.

## Inspection

`kit.inspect(mesh, { uv, resolution, scale })` reports, for any mesh: triangles, vertices, bounds and size, area; topology on welded positions (open edges and their loops, non-manifold edges, edges whose two faces wind against each other, components, `closed`, Euler characteristic and genus); degenerate, sliver and duplicate triangles (a sliver is a triangle with a corner near 180 degrees, or narrower than `minFeature`, default 0.02% of the mesh's size and at least 0.1 mm: the ones that break shading and simplification; long thin strips that are only narrow, like a bevel along a board, are counted apart as `thin` and are not an issue); normals that are not unit or point away from their face; and the uv set (`uv` or `uv2`): layout (tile or atlas), charts, stretch (area-weighted anisotropy of the map, 1 is perfect), density spread, uv units and texels per meter (at `resolution`, divided by the material `scale`), flipped triangles, overlap (atlases) and triangles outside 0..1. `issues` lists what deserves attention in plain words. Borders between the parts of one asset (a region boundary, a cut and its reveal) are open edges of each part; `motor inspect` and `view --inspect` also check the asset as a whole.

## The loop: model, look, fix

1. `node cli/motor.mjs inspect --game <g> --asset <name> [--params '{json}']`: builds the asset in Node with the same kit (no browser, a second or two) and prints each part's report plus the whole asset's topology. Fix what `issues` says before looking.
2. `node cli/motor.mjs view --game <g> --asset <name> --inspect`: one contact sheet in about five seconds with the lit views, wire, normals and uv checker views, the problems drawn on the model (open edges red, non-manifold edges magenta, degenerate triangles yellow, faces against their normals orange), a uv stretch heat map (blue 1x to red 2.5x) and each part's uv layout; the report is printed too. `--turntable 8` shows it from eight sides; `--uv` adds only the uv layouts.
3. Place it in the scene and look at it in its light (tools.md, How to verify your work).

`games/sandbox/assets/eased-boards.js` shows `kit.extrude` with eased edges (round and chamfered bevels, rounded and per-corner outlines, a bevel that grows along the board, an arched rail, a leg with levels). `games/sandbox/assets/` also has three modeling examples: `stump.js` (distances, regions, unwrap, recipes), `mushroom.js` (blends, polar repetition, colors, two regions without textures) and `arch-wall.js` (mesh booleans with split reveals, chamfers, unwrap); `games/sandbox/modeling-test.js` places them.
