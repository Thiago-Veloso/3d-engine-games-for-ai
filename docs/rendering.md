# Rendering quality

What the renderer offers beyond the base look (PBR, sun and sky, cascaded shadows, fog, water, bloom, tone map, in `scene.md`): anti-aliasing, ambient occlusion, many local lights with shadows, transparency for glass and liquids, reflections, tangents for normal maps, and GPU culling of meshlets for dense meshes. Each costly feature is the game's choice (off until the game asks), and the quality preset decides how it runs (or whether: `low` has no AO or SSR). Every feature shows in `profile` as a cost, and most have a debug view.

```js
scene.rendering({
  antialias: 'taa',                    // 'msaa' (default) | 'taa' | 'none'
  taa: { feedback: 0.9, sharpness: 0.15 },
  ao: { intensity: 1, radius: 1 },     // or true / false (default false)
  ssr: { intensity: 1, maxDistance: 40, thickness: 0.35 }, // or true / false (default false)
});
```

Call it in `setup` (pipelines compile then; changing it later compiles on the spot, a hitch). `window.engine.setRendering(opts)` does the same from tools; URL parameters `aa=msaa|taa|none`, `ao=0|1`, `ssr=0|1` override the game's choice for A/B comparisons (`shot --query "aa=taa&ao=1&ssr=1"`). `window.engine.rendering()` (also in `info().rendering`) reports the choices, what runs this frame, the lights (count, clustered, shadowed lights, atlas tiles, tiles drawn this frame) and the probes.

## Anti-aliasing

- **MSAA** (default): 4 samples per pixel on geometry edges; no history, no ghosting; does nothing for shading aliasing (thin highlights, alpha cutouts beyond alpha-to-coverage).
- **TAA**: one sample per pixel, the projection jittered by a sub-pixel offset each frame (Halton 2,3, 8 phases) and resolved against last frame's image: reprojected with motion vectors (every opaque and cutout surface writes its own, from last frame's instance matrix, joint palette, wind and custom vertex hook at last frame's time, so moving, skinned and swaying things stay sharp), sampled with a Catmull-Rom filter, and clipped to the color range of the pixel's neighborhood (variance clipping in YCoCg, so stale history cannot ghost). The sky reprojects by the camera's rotation. `feedback` (0.9) is how much history is kept while still (lower: less blur in motion, more shimmer); `sharpness` (0.15) offsets the resolve's softness. History resets when the camera jumps more than 4 m in a frame. Transparent surfaces, water and particles have no motion vectors (they take those of what is behind them; clipping limits the trail). A static copy moved with `updateInstance` has no motion vector for that frame.
- **none**: one sample, no resolve (stylized looks, or a game's own post AA).

TAA costs a prepass (below) and a full-screen resolve; with it the main pass is single-sample and shades each pixel once (depth-equal after the prepass), which usually pays for it. Screenshots (`screenshot()`, `shot`) render 12 frames first so temporal features converge (game time does not move).

## Prepass

When TAA, AO or SSR run, opaque and cutout surfaces are drawn once more before the main pass into depth, a normal buffer (world normal) and a linear depth buffer (32-bit), plus motion vectors with TAA. Cutouts are tested there (the only place with `discard`); the main pass then shades with depth-equal. With MSAA the prepass is single-sample with its own depth and the main pass keeps its usual path.

## Ambient occlusion (GTAO)

Ground-truth AO (Jimenez et al. 2016) from the prepass: per pixel of a buffer at the quality's scale, a few slice directions rotated per pixel and per frame, horizons searched within `radius` meters on both sides, the visible arc integrated around the normal. A depth-aware 4x4 blur and a temporal blend with last frame's result (reprojected, rejected where depth changed) remove the noise, with or without TAA. The shading reads it with a depth-aware upsample and applies it to indirect light only (sky, ground bounce, reflections), with a multi-bounce correction so bright surfaces darken less; direct sun and local lights are left to their shadows. `intensity` scales the effect; `radius` is the reach in meters (small for contact darkening, about a meter for corners and furniture). It multiplies the material's own AO (`ormMap`) and ambient volumes.

| Quality | AO buffer | Slices | Steps per side |
|---|---|---|---|
| low | off | | |
| medium | half | 2 | 6 |
| high | half | 3 | 8 |
| ultra | full | 4 | 8 |

Debug view `ao` shows the AO buffer (white open, dark occluded).

## Local lights: clustered, with shadows

Lights (`scene.light`, asset `lights`) are assigned to a 16x9x24 grid of froxels over the view (exponential depth slices) by a compute pass each frame, and each pixel adds only the lights of its froxel, in the same order a plain loop would (identical result, far less work with many lights). The nearest lights are kept up to the quality's `maxLights` (low 128, medium 256, high and ultra 1024), and each froxel holds up to `lightsPerCluster` (low 32, medium and high 64, ultra 96; nearest first). Views other than the main one (the water's reflection, reflection probes) loop the nearest 64. Debug view `lights` tints the scene by how many lights reach each pixel (blue none, green few, yellow, red 16 or more).

**Shadows of local lights:** `scene.light({ ..., shadow: true, shadowBias })` gives a spot light one tile and a point light six (a cube) in one shadow atlas. Each frame the shadowed lights in view are ranked by size on screen; the most important ones up to the quality's count get tiles sized to it (powers of two, kept while within 2x so resolution does not flicker; halved for the least important when the atlas is full), filtered 3x3. A tile is drawn again only when its light moved, its tile moved, or a moving model is within the light's range; a budget of tile draws per frame (oldest first) spreads the rest. Static lights over static scenes cost nothing after their first frame. Transparent materials cast no shadow unless `castShadow: true`.

| Quality | Shadowed lights | Atlas | Largest tile | Tile draws per frame |
|---|---|---|---|---|
| low | 2 | 1024 | 256 | 6 |
| medium | 8 | 2048 | 512 | 12 |
| high | 16 | 4096 | 1024 | 24 |
| ultra | 32 | 4096 | 1024 | 48 |

Debug view `atlas` shows the atlas. `profile` reports `lightShadows` (cost of the tiles drawn) and `clusters` (negative: what the clusters save against looping every light).

## Transparency: glass and liquids

A material is transparent when `opacity < 1` or `transmission > 0`:

| Field | Meaning |
|---|---|
| `opacity` | 0..1: how much of the diffuse surface covers what is behind (varnished glass, colored film, holograms); highlights and reflections stay at full strength |
| `transmission` | 0..1: light through the surface (glass, water, liquids), tinted by `color`, reduced by Fresnel |
| `ior` | index of refraction (1.5 glass, 1.33 water, 1.45 oil); sets the Fresnel reflectance and how much rays bend |
| `thickness` | meters the light travels inside: how far the refracted image shifts (a pane 0.01, a bottle wall 0.05, a solid sphere about its radius) |
| `roughness` | also blurs what is seen through (frosted glass) |
| `doubleSided` | thin open shapes (panes, bottles): back faces drawn first, then front faces |

Transparent copies are drawn after opaque surfaces, sky and water, one by one from far to near (each copy of an instanced set sorted on its own), with depth test and no depth write, then particles. With `transmission`, the scene behind is read from a copy of the frame made just before (with mips: rough glass reads a blurrier level), offset along the refracted ray by `thickness`; a glass over an earlier glass refreshes the copy first so the far one shows through the near one (`refractionCopies` per frame: low 0 (no refraction: the background shows through untinted, dimmed by Fresnel), medium 2, high 4, ultra 8). No AO or screen-space lookups apply to transparent pixels. Transparent surfaces are in the water reflection (without refraction) and not in reflection probes. Cost shows as `transparent` in `profile`.

## Reflections

Three sources, each replacing the one before where it has an answer: the sky (always), baked **reflection probes**, and **screen-space reflections**.

**Probes:** `scene.reflectionProbe({ position, size: [w, h, d] | min, max, center, blend, intensity })` bakes a cube map at `position` (opaque surfaces, sky, sun and local lights; not transparent surfaces, water or particles) once textures and images have loaded, one probe per frame, then prefilters it by roughness (GGX) into its mips. Surfaces inside the box use it with full weight, fading over `blend` meters (default 0.5) outside; lookups are parallax-corrected against the box, so make the box the room's walls. Probes replace the sky's reflection and are not dimmed by ambient volumes (they already hold the room's darkness). Up to 16 probes; face size by quality (low 64, medium 128, high and ultra 256). `probe.bake()` bakes one again (after the scene, the time of day or the lights changed); `renderer.bakeProbes()` all of them; a quality change rebakes. A bake costs about six scene renders at probe size.

**SSR:** each pixel of a smooth surface (roughness under 0.6) marches its reflected ray through this frame's depth in screen space (steps by quality: medium 24, high 40, ultra 64; off at low), refines the crossing, and reads last frame's image at the hit (reprojected; blurrier mips for rougher surfaces). Confidence fades at screen edges, at the ray's end, for rough surfaces and for rays toward the camera, where probes or the sky take over. With TAA the start of each ray is jittered and averaged over frames; without it the steps are fixed. `maxDistance` is the ray length in meters, `thickness` how deep a surface is assumed to be (rays passing farther behind one go on). Reflections show only what is on screen: pair SSR with a probe indoors.

## Normal maps and tangents

Normal maps use MikkTSpace tangents, the convention of Blender, Substance, xNormal and glTF, so maps baked there shade as baked: `mesh.computeTangents()` in the mesh kit, the file's tangents or computed ones for glTF (import.md), and the shader builds the frame per pixel from the interpolated normal and tangent like the bakers do. Without tangents a frame is derived per pixel from screen derivatives (fine for tiling textures; seams can show on baked maps).

## Meshlets: GPU cluster culling

`meshlets: true` on a material (or `scene.asset(path, { meshlets: true })`) cuts its meshes and every level of detail into meshlets (up to 64 vertices and 124 triangles, each with a bounding sphere and a normal cone; `tools/mesh/meshlets.js`, built in the worker with the levels) and draws its static copies GPU-driven: each frame a compute pass picks each copy's level by projected error (per copy, not per 24 m cell), culls the copy and then each cluster against the frustum and its normal cone (clusters whose every triangle faces away), and writes the surviving triangles into an index buffer; one indirect draw per (mesh, material) then draws every visible cluster of every copy, its vertex shader pulling the vertex from storage. It works in the main pass and the prepass (TAA, AO, SSR), with the material's own shader hooks, tangents and uv2; shadows, reflections, debug views and moving copies draw the same meshes the usual way. Not for cutouts, transparent, terrain or skinned materials (they ignore it).

When it pays: many copies of dense opaque meshes (rocks, statues, architecture pieces in the tens of thousands of triangles). On an M1 in Chrome, 1,500 rocks of 82 k triangles: main pass 11 M triangles and 15 ms to 2.3 M and 7 ms, frame 23 to 18 ms; 400 of them: main pass 2.7 M to 0.6 M triangles, frame 9.3 to 8.6 ms (noise is about 0.5); the culling itself costs about 0.2 ms. For a handful of copies, or meshes of a few thousand triangles, the usual path is as fast: leave it off. A cluster's bounds do not follow wind or custom vertex hooks that move vertices far. `?meshlets=0` turns the path off for A/B comparisons; `info().meshlets` reports batches, copies, visible clusters and triangles (read back every 30 frames, or every frame while timing); `profile` lists the saving as `savedByEngine.meshlets`.

## Costs (Chrome, M1, 1280x720)

Measured with `profile` on the sandbox gallery (`games/sandbox/render-test.js`) and the stress scene; see `ENGINE.md` section 10 for the current numbers. Rough guide: TAA about the same as MSAA or cheaper (prepass plus resolve, against 4x multisampled shading), AO about 0.5 to 1 ms at half resolution, SSR 0.3 to 1.5 ms by how much glossy surface is on screen, each glass copy one draw (plus a frame copy when it refracts over another), clustered lights cheaper than any loop beyond a handful of lights, light shadows only for the tiles drawn that frame.
