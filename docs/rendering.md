# Rendering quality

What the renderer offers beyond the base look (PBR, sun and sky, cascaded shadows, fog, water, bloom, tone map, in `scene.md`): anti-aliasing, ambient occlusion, many local lights with shadows, transparency for glass and liquids, reflections, tangents for normal maps, GPU culling of static copies, and GPU culling of meshlets for dense meshes. Each costly feature is the game's choice (off until the game asks), and the quality preset decides how it runs (or whether: `low` has no AO or SSR). Every feature shows in `profile` as a cost, and most have a debug view.

```js
scene.rendering({
  antialias: 'taa',                    // 'msaa' (default) | 'taa' | 'none'
  taa: { feedback: 0.9, sharpness: 0.15 },
  ao: { intensity: 1, radius: 1 },     // or true / false (default false)
  ssr: { intensity: 1, maxDistance: 40, thickness: 0.35 }, // or true / false (default false)
});
```

Call it in `setup` (pipelines compile behind the loading screen); called while the game runs, the new choices take effect once their pipelines have compiled in the background, a fraction of a second later, with no hitch (Pipelines, below). `window.engine.setRendering(opts)` does the same from tools; URL parameters `aa=msaa|taa|none`, `ao=0|1`, `ssr=0|1`, `contact=0|1` override the game's choice for A/B comparisons (`shot --query "aa=taa&ao=1&ssr=1"`). `window.engine.rendering()` (also in `info().rendering`) reports the choices, what runs this frame, the lights (count, clustered, shadowed lights, atlas tiles, tiles drawn this frame), the reflection probes and the irradiance volumes (`gi`). Bounce light (diffuse global illumination) comes from irradiance volumes the game places (below).

## Quality levels

`low`, `medium`, `high`, `ultra` and `max` (debug keys 1 to 5, `?q=`, `--q`, `engine.setQuality`) set how each feature runs; the tables on this page give each level's numbers. `max` is the reference for what the engine can show, not a setting for players: the full display resolution (window times devicePixelRatio, no cap), 32 shadow taps with a 24-tap blocker search, every cascade redrawn every frame, 400 m of shadows, cloud octaves 8, finest levels of detail (`lodScale` 3), full-resolution AO with 6 slices and 12 steps, 96 SSR steps, 128 lights per cluster, 48 shadowed local lights redrawing up to 96 tiles a frame, 512 probe faces, 16 refraction copies, grass x1.5. Texture sizes, shadow map size and the scatter `density` stay at ultra's (memory, not speed, limits them; the world's layout is the same). On an M1 at a 1440x900 window with devicePixelRatio 2 (5.2 M pixels): sandbox 44 ms at ultra and 81 at max, stress 58 and 60. Games define their own settings from these pieces (`scene.rendering`, `resolution`); the levels are only starting points.

## Pipelines: compiled before they are needed

Every pipeline variant the materials and settings in use need (main, prepass, shadow, reflection, meshlet, grass, sky, water, particles, post, TAA, AO, the game's effects) is created with `createRenderPipelineAsync` before the first frame, behind the loading screen ("Compiling shaders"), and the game becomes ready when they are all done. While the game runs, nothing compiles inside a frame:

- A material that appears later (streaming, a new asset) compiles in the background, one pipeline at a time so the GPU process keeps presenting frames; its objects are drawn from the frame its pipeline is ready (a few frames later), never with a stall.
- A quality change (keys 1 to 5) or `scene.rendering` while running keeps the current settings until every pipeline of the new ones is ready, then switches in one frame. Tools (`engine.setQuality`, `engine.setRendering`, paused renders, screenshots) switch at once and compile on the spot, since they need the complete picture now.
- Pipelines the engine cannot know in advance and must have whole (the grass ground capture, impostor bakes) are compiled before they run.

In Chrome on an M1, turning TAA and AO on at runtime in the sandbox froze one frame for 570 to 880 ms with direct compilation and leaves the worst frame at 70 to 80 ms with this (switch applied 1 to 2.8 s later); the first 3 s after loading had one 83 ms frame before and none now; the load spends 0.1 to 0.7 s compiling. `rendering().pipelines` reports `async`, `sync`, `syncAfterReady` (must stay 0 in play; `lastSync` names them), `pending` and `loadCompileMs`; `?pipelines=sync` compiles the old way for A/B. `engine.idle()` waits for pending pipelines and switches.

## Resolution and upscaling

The display is the canvas's CSS size times `devicePixelRatio`: the most pixels a browser exposes (a full window on a 13" Retina MacBook is 2880x1800, 5.2 M pixels, against 1.3 M at one pixel per CSS pixel). The scene is drawn at a render resolution of its own and upscaled to the display, so the cost follows the pixels the game chooses, not the window or the screen.

```js
scene.rendering({ resolution: 0.75 });                              // a fraction of the display in each axis (0.1..1)
scene.rendering({ resolution: { pixels: 2.2e6 } });                 // a drawn pixel count, the window's aspect, never above the display
scene.rendering({ resolution: { frameMs: 14, min: 0.5, max: 1 } }); // dynamic: the scale moves between min and max to hold this GPU time
scene.rendering({ resolution: { upscale: 'sharp', sharpness: 0.25 } });
scene.rendering({ resolution: { scale: 0.67, upscale: 'temporal' } });   // render at two thirds, reconstruct the display's detail over frames
scene.rendering({ resolution: 'quality' });                         // back to the quality's own density
```

Without a setting, each quality draws a density of render pixels per CSS pixel, capped by the display: low 0.75, medium 1, high 1.5, ultra 2, max the display (on a Retina screen: medium draws a quarter of the display's pixels, ultra all of them). A game offers its players a render-resolution setting with these modes (a percentage slider, a fixed pixel count, or a frame-time target), changeable at any time: a change reallocates the screen targets, never compiles a shader.

- `upscale: 'browser'` (default): the canvas stays at the render size and the page stretches it (bilinear, free, softer).
- `upscale: 'sharp'`: the frame is tone mapped at the render size, then one pass draws it to the canvas at the display size with a Catmull-Rom filter clamped to the four nearest pixels (no ringing), plus `sharpness` (0..1, 0.25) of local contrast within that range. Edges and texture stay crisper than a bilinear stretch. It costs about 1 to 2 ms on an M1 at a 2880x1800 output (sandbox, medium; a plain bilinear pass at that size already costs about 1 ms, so most of it is writing the full-size canvas), which is why it is opt-in.
- `upscale: 'temporal'`: temporal upscaling (TAAU). It turns TAA on (single-sample main pass, prepass with motion vectors) and replaces TAA's resolve with one at the display size: each display pixel reconstructs the current frame from the 2x2 render samples around it, weighted by their distance in display pixels (a sample right on the pixel counts fully, a far one barely), blends it into its own history at display resolution, reprojected by the motion vectors and clamped to the 2x2 neighbourhood's color range, so over the frames the jittered samples (8 to 32 Halton phases, more the lower the scale) fill in display-resolution detail. Textures get a mip bias of log2(scale) so they keep display detail; levels of detail follow the display size; bloom is drawn from the render-size frame; tone mapping and the game's effects run at the display size. `rendering.taa.feedback` and `sharpness` apply (TAAU sharpens twice as much). History lives at the display size, so a dynamic resolution change does not reset it. At 0.6 a still view is within 3.7 levels of 255 of native TAA on average (the sharp spatial upscale: 7.2); in motion edges stay clean; particles and transparent surfaces have no motion vectors and look softer. Screenshots settle 32 frames.
- `frameMs`: every 45 frames the scale is corrected toward the target in steps of 5%. With GPU timestamps (Chrome, Edge, kept on while it runs) from the GPU time: down when over 92% of the target, up when under 70%. Without them (Safari, Firefox) from the median frame interval, which vsync quantizes (16.7, 33.3 ms...): down when over 110%, up when under 70%, and otherwise a 5% probe up every 3 windows while the frame holds the target, the wait doubling (up to 16) each time a probe costs a frame; `stats.frameEstMs` is the interval it used. Pair it with `upscale: 'temporal'`: changes then never reset the history.

The game's post effects run at the render size, before the upscale. Levels of detail and other pixel-size decisions follow the render size. `rendering().resolution` reports the render size, drawn pixels, output and display sizes, the scale and the upscale in use; `profile` reports `resolution`, `pixels`, `output`, `display`; the HUD shows drawn megapixels and the upscale. URL parameters `res=0.75` (scale), `res=2000000` (pixels), `res=14ms` (frame time) and `upscale=sharp|browser|temporal` override the game's choice; `motor profile --window 1440x900 --dpr 2` measures a full Retina window.

## Anti-aliasing

- **MSAA** (default): 4 samples per pixel on geometry edges; no history, no ghosting; does nothing for shading aliasing (thin highlights, alpha cutouts beyond alpha-to-coverage).
- **TAA**: one sample per pixel, the projection jittered by a sub-pixel offset each frame (Halton 2,3, 8 phases) and resolved against last frame's image: reprojected with motion vectors (every opaque and cutout surface writes its own, from last frame's instance matrix, joint palette, wind and custom vertex hook at last frame's time, so moving, skinned and swaying things stay sharp), sampled with a Catmull-Rom filter, and clipped to the color range of the pixel's neighborhood (variance clipping in YCoCg, so stale history cannot ghost). The sky reprojects by the camera's rotation. `feedback` (0.9) is how much history is kept while still (lower: less blur in motion, more shimmer); `sharpness` (0.15) offsets the resolve's softness. History resets when the camera jumps more than 4 m in a frame. Transparent surfaces, water and particles have no motion vectors (they take those of what is behind them; clipping limits the trail). A static copy moved with `updateInstance` has no motion vector for that frame.
- **none**: one sample, no resolve (stylized looks, or a game's own post AA).

TAA costs a prepass (below) and a full-screen resolve; with it the main pass is single-sample and shades each pixel once (depth-equal after the prepass), which usually pays for it. Screenshots (`screenshot()`, `shot`) render 12 frames first so temporal features converge (game time does not move).

## Prepass

When TAA, AO, SSR or contact shadows run, opaque and cutout surfaces are drawn once more before the main pass into depth, a normal buffer (world normal) and a linear depth buffer (32-bit), plus motion vectors with TAA. Cutouts are tested there (the only place with `discard`); the main pass then shades with depth-equal. With MSAA the prepass is single-sample with its own depth and the main pass keeps its usual path.

## Sun shadows and contact shadows

The sun (and each extra directional light with shadows) renders cascades split mostly logarithmically (`split` 0.97: 97% log, 3% uniform, from half a meter), so the first cascade covers the first three to four meters at about 2.5 mm a texel at medium quality: chair legs and rails cast their own shadows. Each cascade is fitted to a sphere around its slice of the view (the unzoomed one) and snapped to whole texels, so its texels never crawl when the camera moves or turns; cascades refreshed less often than every frame (`shadowInterval` of the quality) are drawn 10% wider and redrawn as soon as the view leaves that margin, so a cached cascade always covers what is seen; its periodic redraws keep the same projection until the view leaves the margin. A due cascade is not drawn again at all when nothing in it can have changed: same projection, same static content (layout, transforms, materials, origin), and no caster that moves in it (moving copies, materials with `wind`, a vertex hook or `maxDistance`, grass shadows), so a still scene or a still camera over still things costs no shadow passes (stress with its movers held still: 9.2 to 8.15 ms GPU). The last 12% of each cascade blends into the next one, so no seam shows where the resolution changes.

`shadows: { cache: true }` also keeps a copy of each sun cascade's still casters (a second depth array the size of the shadow map: 16 MB a cascade at 2048, 64 at 4096): a redraw then copies the still part back and draws only what moves. It pays only where still casters are heavy and the GPU copies depth fast; on an M1 the copy costs more than it saves (stress, whose trees sway: 0.4 to 1 ms more per frame; sandbox: shadow passes 1.0-1.5 to 0.55-1.0 ms but the frame no faster), so it is off by default: measure with `profile` before turning it on. `skip` `shadowCache` turns both off for A/B.

Shadows are filtered with contact hardening (PCSS): a blocker search (`blockers` taps on a Vogel disk) finds how far above the receiver the occluder is, the penumbra is that distance times the light's angular size (`softness`, degrees: 0.53 is the real sun, sharp at a chair's foot and a few centimeters soft under a tree's crown; larger for a hazy or stylized light), never under `minRadius` texels (1.5, which removes the texel stairs), and `samples` hardware-filtered taps on a Vogel disk average it. Each tap compares against the receiver's own plane (from its geometric normal), so wide kernels on sloped ground do not self-shadow, and a pixel the search finds unblocked costs only the search. The disk turns per pixel (interleaved gradient noise) and, with TAA, per frame too, so the noise resolves into a smooth penumbra; with MSAA the pattern is fixed on screen and does not crawl. Contact shadows only act where the shadow map is lit, so they never add a hard edge inside a soft penumbra.

```js
scene.rendering({ shadows: { samples: 16, blockers: 12, softness: 0.53, minRadius: 1.5, split: 0.97, distance: 110, cache: false } });
```

The tap counts are maxima: each pixel spends taps by the area of its disk in shadow-map texels (blocker search about 0.75 a texel squared of its search radius, filter 2 per texel squared of its penumbra radius, at least 4), so a narrow penumbra near a contact or any shadow in a far cascade, whose texels are large, takes a few taps and only wide soft penumbrae take them all; the result matches the full count within noise (stress at high: 0.7% of pixels differ, by at most 44/255 in a dither pattern along edges), at 40 to 45% less filter cost (about 3.5 to 2 ms at 2160x1350). Every key is optional: `samples` and `blockers` default by quality (low 8 and 0, no search: a fixed 1.5-texel soft edge; medium 12 and 8; high 16 and 12; ultra 24 and 16), `distance` (meters of shadowed view) defaults to the quality's `shadowDistance`. URL parameter `shadows=samples,blockers,softness` overrides them for A/B comparisons and `profile` (`shadows=1,0` is the cheapest filter).

The receiver offsets its lookup along its normal by 0.75 texel plus up to 1.5 more as the light grazes, and compares with a depth bias of one texel of that cascade in meters; the caster draws with no bias. So the bias follows the texel size and the slope, never a fixed distance, and shadows meet the objects that cast them (a constant bias of tens of centimeters in light depth, the old one, lifted shadows off feet and moved them away from their casters at a low sun).

`contactShadows: true | { length, thickness }` (rendering, off by default; the asset viewer turns it on) adds screen-space contact shadows for the sun: each lit pixel marches `length` meters (0.3) toward the sun through the prepass's linear depth and is shadowed where something in front lies within `thickness` meters (0.02, plus two pixels' footprint) behind the ray and no deeper behind it than the ray has travelled, fading with the distance along it and toward that depth limit. The pixel's own depth is never tested (at an antialiased silhouette it may hold the object in front, which darkened a fringe around feet on the ground behind them), the march projects with the same jittered matrix the depth was drawn with, and the travel bound keeps a ray that passes just behind a thin leg or rail from being shadowed by it, which a single depth layer cannot otherwise tell from a ray that enters it (that band hugging the feet was the fringe); the shadow map handles occluders deeper than that. It closes the gap a shadow map cannot resolve where a thin thing meets a surface (feet, legs, a cup on a table) and adds the small occlusions under and between objects. It runs the prepass (as AO does) and fourteen depth reads per lit pixel; `skip contactShadows` measures it in `profile`.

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

**Shadows of local lights:** `scene.light({ ..., shadow: true, shadowBias })` gives a spot light one tile and a point light six (a cube) in one shadow atlas. Each frame the shadowed lights in view are ranked by size on screen; the most important ones up to the quality's count get tiles sized to it (powers of two, kept while within 2x so resolution does not flicker; halved for the least important when the atlas is full), filtered 3x3. A tile is drawn again only when its light moved, its tile moved, or a moving model is within the light's range; a budget of tile draws per frame (oldest first) spreads the rest. Static lights over static scenes cost nothing after their first frame. A tile some of whose casters could not be drawn yet (their shadow pipeline still compiling in the background) is drawn again on the next frame; before, such a tile stayed empty of them for good, which left a lamp shade without its shadow when the light was made after the scene had loaded. Transparent materials cast no shadow unless `castShadow: true`.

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

## GPU culling of static copies

Every static (mesh, material) placed 16 times or more, opaque or cutout, is drawn GPU-driven in the main view, the prepass, every sun cascade and the water reflection: each frame one compute pass tests each copy on its own (frustum, `maxDistance`, impostor distance, tiny-object size, terrain occlusion in the main view from a 3x3 grid of rays to the copy's top) and picks its level of detail by projected error, then writes the surviving copies into a list per level; one indirect draw per (mesh, level, material) draws them. On the CPU only the batch is looked at (its bounds against the view, and the range of levels its nearest and farthest copies can take), so the cost no longer grows with the number of 24 m cells. Fewer, smaller, unique things keep the usual per-cell path, as do transparent materials, moving copies, probes, light shadow tiles and debug views. The water reflection culls per copy too (stress across the lake: reflection pass 4.8 to 4.05 ms at medium, 7.2 to 6.3 at high, CPU 5.7 to 2.9 ms). Nothing changes in the image except that culling and detail are now decided per copy: a copy behind a crest that the coarse per-cell test hid while part of it showed is now drawn. Stress at 1440x900 (dpr 2) on an M1: CPU 5.5-5.9 ms to 1.3-2.7 ms and 3.7-5.3 k draws to 0.3-0.7 k at medium (high: 7.0-8.7 to 1.5-3.8 ms), GPU time unchanged; the compute pass costs about 0.2 ms. **Occlusion (two-phase depth pyramid).** When the frame has a depth prepass (TAA, AO, SSR or contact shadows on), the main view also culls copies hidden behind what was drawn: each copy is first tested against last frame's depth pyramid (the prepass's linear depth reduced to its farthest value per 2x2, every mip down to 1x1), reprojected with last frame's camera; the copies that pass are drawn in the prepass, the pyramid is rebuilt from this frame's depth, and the copies the first test hid are tested again against it and the ones that came into view are drawn in a second prepass pass and in the main pass. A copy is never missing for a frame: whatever the first test hides is tested again against the real depth of this frame. Stress at the eye-height views with TAA: 31-42% fewer copies drawn (7.1 k to 4.1-4.4 k, 4.3 k to 2.5 k) and about 1 M fewer triangles; the pyramid and the retest cost about 0.2 ms. Without a prepass (MSAA alone) only terrain occlusion runs: splitting a multisampled main pass to rebuild the pyramid would cost more than it saves on tile-based GPUs. Not yet: occlusion for the shadow cascades and for meshlet clusters. `?hzb=0` (or `skip` `hzb`) turns it off; `profile` lists it as `savedByEngine.hzb`, `info().gpuCulling.occlusion` says whether it ran.

`?culling=0` turns it off for A/B; `info().gpuCulling` reports batches, copies and the copies and triangles drawn in the main view (read back every 30 frames, or every frame while timing); `profile` lists the saving as `savedByEngine.gpuCulling`. Shader hooks keep working: the instance index reaches the vertex shader through an instance-rate vertex attribute (location 15) instead of `instance_index`, so every mesh, prepass and shadow pipeline takes a second vertex buffer of copy slots.

## Normal maps and tangents

Normal maps use MikkTSpace tangents, the convention of Blender, Substance, xNormal and glTF, so maps baked there shade as baked: `mesh.computeTangents()` in the mesh kit, the file's tangents or computed ones for glTF (import.md), and the shader builds the frame per pixel from the interpolated normal and tangent like the bakers do. Without tangents a frame is derived per pixel from screen derivatives (fine for tiling textures; seams can show on baked maps).

## Meshlets: GPU cluster culling

`meshlets: true` on a material (or `scene.asset(path, { meshlets: true })`) cuts its meshes and every level of detail into meshlets (up to 64 vertices and 124 triangles, each with a bounding sphere and a normal cone; `tools/mesh/meshlets.js`, built in the worker with the levels) and draws its static copies GPU-driven: each frame a compute pass picks each copy's level by projected error (per copy, not per 24 m cell), culls the copy and then each cluster against the frustum and its normal cone (clusters whose every triangle faces away), and writes the surviving triangles into an index buffer; one indirect draw per (mesh, material) then draws every visible cluster of every copy, its vertex shader pulling the vertex from storage. It works in the main pass and the prepass (TAA, AO, SSR), with the material's own shader hooks, tangents and uv2; shadows, reflections, debug views and moving copies draw the same meshes the usual way. Not for cutouts, transparent, terrain or skinned materials (they ignore it).

When it pays: many copies of dense opaque meshes (rocks, statues, architecture pieces in the tens of thousands of triangles). On an M1 in Chrome, 1,500 rocks of 82 k triangles: main pass 11 M triangles and 15 ms to 2.3 M and 7 ms, frame 23 to 18 ms; 400 of them: main pass 2.7 M to 0.6 M triangles, frame 9.3 to 8.6 ms (noise is about 0.5); the culling itself costs about 0.2 ms. For a handful of copies, or meshes of a few thousand triangles, the usual path is as fast: leave it off. A cluster's bounds do not follow wind or custom vertex hooks that move vertices far. `?meshlets=0` turns the path off for A/B comparisons; `info().meshlets` reports batches, copies, visible clusters and triangles (read back every 30 frames, or every frame while timing); `profile` lists the saving as `savedByEngine.meshlets`.

## Foliage and thin surfaces

Materials with `translucency > 0` are thin sheets (leaves, blades, cards, paper). The shader works out which side of the sheet the viewer sees from the face itself, so authored "volume" normals (pointing out of a crown or up a grass clump) only soften the shading: the sun on the viewer's side reflects, the sun on the far side shines through, tinted by the albedo and `translucencyColor` and scaled by `translucency`, a little stronger looking toward the sun (forward scattering), shadowed like the rest. Transmission never exceeds what the sheet reflects lit from the front, so backlit leaves glow green-yellow and never go white; specular uses the side the viewer sees (grazing reflections off normals facing away were what made backlit foliage white). Values: thin leaves and blades `translucency` 0.6 to 0.9 with a slightly warm `translucencyColor` (`'#f0f08a'`), waxy leaves `specular` 0.35 to 0.5 and `roughness` 0.4 to 0.7. For any material: `specular` (0.5 = 4% reflectance at normal incidence, the default), `sheen` (0..1) with `sheenColor` and `sheenRoughness` (a soft fuzz rim: cloth, velvety leaves). Opaque surfaces without these fields shade as before. Looking into a low sun, the bright veil around the sun is the fog's in-scatter and bloom, not the foliage.

## Grass

```js
const meadow = scene.grass({
  radius: 40, density: 300, near: 6,               // m of blades, blades per m² at full density, m of full density
  kinds: [{ weight: 0.6, height: [0.25, 0.55], width: [0.003, 0.006], bend: 0.5, lean: 0.25,
            base: '#24330f', tip: '#8c9147', translucency: 0.8, roughness: 0.55, specular: 0.45, sheen: 0 }],  // up to 4
  clump: { size: 0.7, follow: 0.35, lean: 0.25, heightVariation: 0.3 },
  wind: { strength: 1, scale: 0.08, speed: 1.6, flutter: 1 }, bend: { strength: 1 },
  masks: [{ map: kit.tex('meadowMask', {}, { module }), area: [x0, z0, x1, z1] }],   // up to 2, read with mask(i, p) in hooks
  wgsl: { functions, density: 'd *= ...;', blade: 'b.tip = ...;' },                   // the game's WGSL (below)
  tint: { distance: 120, start: 0.35, strength: 1, rootShade: 0.75 },
  benders: ['player', { entity: id, radius: 0.5 }, { position: [x, y, z], radius }],
  castShadow: true, shadowCascades: 1,
});
meadow.set({ density: 200 }); meadow.enabled = false; meadow.benders.push({ entity: cart, radius: 1 }); meadow.stats(); meadow.remove();
```

Blades grow on terrain materials and on any material with `ground: true` (a ground mesh, a mound, a streamed tile): the ground is captured from above around the camera (a depth render, made again when the camera moves a sixteenth of its size or the static content changes), so blades follow any terrain and streamed world. Whenever the view changes a compute pass generates them in 2 m world-anchored tiles (one workgroup per tile; tiles out of view or without ground stop at once): positions from a low-discrepancy sequence per tile (the same blades every frame, so TAA holds), density, clumps (Voronoi cells of `clump.size`: kind, height and facing per clump, blades leaning apart from its center), kinds by weight, culling per blade, then a near and a far bucket drawn as indirect instanced strips (5 and 2 segments). Thinning with distance keeps the first blades of each tile's sequence and widens them (beyond `near` the count falls as the square of the distance; blades thinner than `minWidthPx` are widened and kept with the matching probability), so coverage stays and nothing pops; over the last fifth of `radius` they shrink into the ground tint. The vertex shader bends each blade (a quadratic curve) by its lean, travelling wind gusts (the environment's wind; its default strength 0.25 is 1 here) and the benders (pushed away and flattened). Shading is the engine's: a translucent sheet (glows against the sun, never white), sun shadows (near blades also cast into the first cascade), sky, local lights, fog; darker toward the roots; far blades take the ground's normal. With TAA, AO or SSR they are in the prepass with motion vectors.

WGSL hooks (statements, like material hooks): `density` edits `d` (0..1; starts at mask 0's red, or 1) from `p` (world xz), `h` (ground height), `n` (ground normal), `mask(i, p)`; `blade` edits `b` (`height`, `width`, `lean`, `bend`, `base`, `tip`, `kind`) from `p`, `h`, `n`, `clump` (world xz of the clump's center), `crnd` and `rnd` (random vec4 per clump and per blade) and `dist`; `functions` adds helpers; `gnoise(p)` is value noise. The ground tint: beyond `tint.start` x radius the terrain and ground materials take the blades' coverage-weighted color (a 256² map over `tint.distance` around the camera, from the same density), and under near blades the ground is darkened by `rootShade`.

Quality: density x0.45 / 0.7 / 1 / 1.3 and radius x0.6 / 0.85 / 1 / 1.25 from low to ultra, capture 512 to 2048 px, 60 k to 500 k blades per bucket. Cost (Chrome, M1, medium, 1280x720, the sandbox meadow, about 14 k near and 14 k far blades in view): 1.5 to 2.7 ms GPU over two noisy runs. `rendering().grass` reports the blades generated; `renderer.skip` 'grass' and `profile` measure it.

## Decals

```js
const puddle = scene.decal({ position, rotation: [0, 30, 0], size: [1.4, 0.8, 1],   // the box: width, depth along its y (the projection), length
  texture: kit.tex('puddle', {}, { module }), color: '#ffffff', opacity: 1,
  albedo: 1, normal: 1, roughness: 1, metallic: 0, occlusion: 0,                      // how much of each channel the decal sets
  angleFade: 0.25, edgeFade: 0.3, order: 0 });
puddle.set({ opacity: 0.5 }); puddle.remove();
```

A decal is a box that projects a texture set along its own y axis onto every opaque surface inside it, terrain and meshes alike, before lighting: albedo (by the texture's alpha, tinted by `color`), normal (the decal's normal laid on the surface), roughness, metallic and occlusion (from its orm). It fades where the surface turns away from the projection (`angleFade`: the facing below which it is gone) and near the top and bottom of the box (`edgeFade`). Overlaps stack by `order`, then by age. Textures are the game's GPU recipes (one image each, alpha zero at the borders: `games/sandbox/textures/decals.js`); all decal textures are layers of one set, made again when a new one appears. Decals are assigned to the light clusters' froxels by a compute pass and applied in the main view (not in reflections or probes; not on cutout, transparent or `decals: false` materials). Up to 128 / 256 / 512 / 1024 by quality, 16 to 32 per cluster. They need more than 16 sampled textures per shader stage (Chrome and Edge give 32; elsewhere the engine warns and leaves them out). Cost: the cluster compute plus a few texture reads per decal on a pixel (0.1 ms for the 16 decals of the sandbox meadow).

## Impostors

```js
scene.impostor(treeAsset, { distance: 60, fade: 0.2, frames: 8, size: 1024, hemisphere: true, roughness: 0.8 });
```

Static copies of the asset (`add` and `instances`, before or after the call) beyond `distance` are drawn as one camera-facing quad textured from an octahedral atlas baked from the asset itself: `frames` x `frames` orthographic views (the upper hemisphere by default; `hemisphere: false` for things seen from below) of albedo with coverage, object-space normals and depth, `size` px in all, full mips. The four views around the direction to the camera are blended, each sampled where the camera ray meets its plane; the pixel is lit like a surface (sun, shadows at its baked depth, sky, local lights, fog; the leaves' translucency carries over). Over the last `fade` fraction of the distance the impostor fades in with a screen-door dither and the asset's cutout parts fade out with the complement (TAA turns it into a blend; opaque parts such as trunks switch at the distance). Shadows keep the real parts at their coarse levels of detail. The bake runs after the first frames once the materials are ready (the returned promise; `idle()` waits for it). In the sandbox row the far trees match their meshes within a mean difference of 6/255. `rendering().impostors` lists them.

## Volumetric fog and light

`scene.volumetric(opts)` turns on a participating medium in a froxel volume (cells aligned with the view: a grid across the screen and exponential depth slices up to `distance`), lit by the sun, the extra directional lights, the sky and every local light the game places, each with its own shadows: shafts of sun through leaves and windows, a flashlight's beam, a lamp's cone, a moonlit mist. The medium's look is the game's: the engine has a homogeneous density with an exponential height falloff and a hook where the game writes any density, color and glow in WGSL.

```js
const fog = scene.volumetric({
  density: 0.012,            // extinction per meter at `height` (1/m): 0.01 a light haze, 0.05 a thick fog
  heightFalloff: 0.18, height: 0,   // density times exp(-falloff * (y - height)) above `height`: ground fog; 0 uniform
  anisotropy: 0.65,          // Henyey-Greenstein g: 0 scatters evenly, toward 1 forward (bright halos around the sun and lamps seen through it)
  albedo: '#e8eef5',         // scattering color (1 white, below 1 the medium absorbs)
  ambient: 0.8, sun: 1, lights: 1,  // how much sky, sun and directional lights, and local lights it scatters (0 leaves one out)
  distance: 110, near: 0.4,  // depth range of the volume in meters (beyond it the environment's fog still applies)
  temporal: 0.9,             // how much of the last frames is kept (jittered cells, reprojected: smooth and stable; 0 noisier, sharper in motion)
  params: [0.08, 0.6, 0.35, 0],     // 16 floats for the hook, live: fog.params[1] = 0.8
  shader: {                  // WGSL run per cell before lighting: edit density, albedo, emit (light units), g; read p (world position), t (s), V.user[0..3]
    functions: 'fn myNoise(p: vec3f) -> f32 { ... }',
    density: 'density *= mix(0.4, 1.6, myNoise(p * V.user[0].x + vec3f(t * 0.6, 0.0, 0.0)));',
  },
});
fog.set({ density: 0.03 }); fog.enabled = false; fog.remove(); fog.stats();   // grid, froxels, memory
```

How it works: each frame a fragment pass fills the cells (density from the medium and the hook, light from the sun's cascades with one filtered tap, the clustered local lights with their shadow tiles, the sky's irradiance, and the hook's `emit`), jittered in the cell and reprojected into last frame's volume; a compute pass integrates along each column (energy-conserving: scattering and transmittance to the end of each slice); a full-screen pass composites over the HDR image before TAA using the prepass's linear depth (volumetrics turn the prepass on). Transparent surfaces and particles get the medium of the opaque surface behind them, a close approximation for thin glass and smoke. Cells per quality (x across a 16:9 view, depth slices): low 64x36x32, medium 128x72x64, high 160x90x96, ultra 192x108x128, max 256x144x128; memory about 8 bytes per cell three times (medium 14 MB, high 32 MB). Cost on the M1 at 1280x720 (sandbox): about 1.0 ms at medium and 1.9 ms at high for the three passes, plus the prepass when the game uses none of TAA, AO or SSR (about 1 ms). It runs in views too, each with its own volume. `?fog=1` in the sandbox (`games/sandbox/fog-test.js`: drifting noise in the hook, a flashlight following the camera, `&beam=1` a lamp's cone at night). A beam is seen best from the side: with a strongly forward medium (`anisotropy` 0.6 and up) a lamp held by the viewer lights the fog mostly ahead of it, as in real fog.

## Views (render targets, split screen)

`scene.view(opts)` (scene.md, Cameras, views and render targets) renders the scene again from another camera, through the same pipeline as the main view, with its own targets and its own quality: the cost is that of the main view at the view's size and settings, minus what views share (batches, local light shadow tiles, grass, probes) and minus the sun cascades when `shadows: 'main'` (the default for textures). Measured on the sandbox (Chrome, M1, main view 1280x720 medium): a 640x360 monitor at `quality: 'low'` with MSAA costs about 2.9 ms of GPU each time it renders (main pass 2.2, bloom 0.2, mips 0.2, tone 0.1) and 0.6 ms of CPU, so `every: 2` halves it; a 960x540 HDR mirror with the main view's shadows about 2 ms and 0.5 ms of CPU. A view with `shadows: 'own'` adds its own cascades (about the main view's shadow cost) and their memory (`shadowSize`² x cascades x 4 bytes: 48 MB at medium): give it smaller `quality: { shadowSize, cascades }`. Levers, in order: `every` (a minimap or a far screen needs no 60 fps), size, `quality` (`'low'` or overrides), `rendering` (MSAA instead of TAA, no AO or SSR), `shadows: 'main'`, `enabled: false` when it cannot be seen (the game knows: the monitor is behind the player, the mirror faces away). `profile` lists each view's passes as `view <name> <pass>` and the cost of all views together (`views`); `engine.views()` gives each view's size, draws, triangles and CPU ms.

## Ray-traced sun shadows and ambient occlusion

```js
scene.rendering({ rayTracing: {
  shadows: { rays: 1, softness: 0.53, distance: 10000 },   // or true / false; softness in degrees (default: shadows.softness)
  ao: { rays: 1, radius: 1, intensity: 1 },                 // or true / false
  scale: 0.5,                                               // trace resolution as a fraction of the render resolution
  history: 24,                                              // frames the denoiser accumulates where the view is still
} });
scene.rendering({ rayTracing: true });                      // both, with the quality's defaults
scene.rendering({ rayTracing: false });                     // back to shadow maps and GTAO
```

A setting games offer their players (on, off, scale, rays), available on every machine WebGPU runs on; nothing turns it off by device. Off by default. While the ray world builds (about a second for the sandbox, in workers) and whenever it is off, the sun's shadow comes from the shadow maps and ambient occlusion from GTAO (if the game asked for `ao`), so the picture is never left without shadows. With it on:

- **Sun shadows:** each traced pixel (the prepass's depth and normal; the prepass runs whenever ray tracing is on) sends `rays` shadow rays toward points of the sun's disc, a cone `softness` degrees wide (0.53 is the real sun), any hit, skipping copies that cast no shadow (`castShadow`), with alpha-tested leaves cut out. The penumbra grows with the distance to the blocker as it does in reality: sharp where a chair leg meets the floor, a few centimeters soft under a tree's crown, `softness: 0` a hard shadow. The main pass reads the result instead of the cascades for opaque and cutout surfaces; transparent surfaces, water and particles keep the shadow maps, so the cascades are still drawn. Shadows reach as far as `distance`, not the cascades' `shadowDistance`.
- **Ambient occlusion:** `rays` cosine-distributed rays per pixel within `radius` meters, the closest hit weighted by `1 - (t / radius)²`, so occluders near the surface darken most; it sees what the screen does not (under a seat, behind an object, off screen) and replaces GTAO, applied as GTAO is (indirect light only, multi-bounce, scaled by `intensity`).
- **Shared denoiser:** both signals go through one spatiotemporal filter. Temporal: each traced sample is reprojected (motion vectors with TAA, camera reprojection otherwise; the history cell follows the sample's motion, so a still view never blurs), accepted where its depth and normal match, blended over up to `history` frames and clamped to the current neighbourhood's range (a moving shadow does not leave a trail). Spatial and upsampling, at the render resolution: a depth- and normal-aware gather from the trace resolution, whose radius for shadows is the penumbra's width on screen (from the averaged blocker distance), so contact shadows stay sharp and wide penumbrae smooth, and for AO a fraction of `radius` shrinking as history grows. Below `scale` 1 the traced pixel moves inside its cell every frame, so history gathers every pixel.

| Quality | `scale` | `rays` |
|---|---|---|
| low, medium | 0.5 | 1 |
| high | 0.75 | 1 |
| ultra | 1 | 1 |
| max | 1 | 2 |

Cost (Chrome, MacBook Air M1, 1280x720, medium, scale 0.5, one shadow and one AO ray): sandbox trace 2.4 ms and denoise 1.6 ms; the main pass is 2.7 ms cheaper with no shadow-map filter for opaque surfaces and GTAO (0.8 ms) is not run, so the frame cost the same as shadow maps with GTAO (11.4 against 11.3 ms GPU). The stress scene is the worst case on the M1: a forest of alpha-tested crowns in view, where most shadow and AO rays cross several crowns: trace 16.8 ms and denoise 2.5 ms, frame 27.8 ms against 13.3 with shadow maps and GTAO; there a game offers a lower `scale` (the trace cost follows the traced pixels: 0.35 is half the rays of 0.5) or keeps it for stronger GPUs. Rays scale with a GPU's compute, so a GPU four times an M1 runs it at full resolution for the same cost (Ray tracing, below). `profile` lists `rtTrace` and `rtDenoise`; `rendering().active` has `rtShadows` and `rtAO`; `info().rayTracing.lighting` the trace size, rays and history. Debug views: `sunshadow` (the sun visibility the main pass reads), `ao` (the AO in use, traced or GTAO). URL parameters `rt=shadows,ao` (or `rt=1`, `rt=0`) and `rtscale=0.5` override the game's choice for A/B comparisons. Screenshots settle `history` + 4 frames.

Limits: geometry the ray world does not hold casts no traced shadow: grass blades (they receive shadows), particles, water; wind and vertex hooks are traced at rest (a swaying crown's shadow does not sway); normal maps do not bend shadow rays. Extra directional lights and local lights keep their shadow maps.

## Irradiance volumes (dynamic diffuse global illumination)

Light that bounces: the sun patch on a floor lighting the room around it, a lamp's cone warming the walls and ceiling, colored light bleeding from a red wall, an interior lit by its windows. A game places irradiance volumes (DDGI, Majercik et al. 2019) where bounce light matters; each is a grid of probes that trace rays into the ray world every frame (or once, as a bake) and store the light arriving from every direction and how far the nearest surface is. Surfaces inside a volume take their diffuse indirect light from it instead of the sky ambient; outside they keep the sky ambient (and ambient volumes) as before.

```js
const gi = scene.irradianceVolume({
  min: [-2.4, 0, -1.6], max: [1.3, 2.6, 2.8],  // or center + size: the box the probes fill (make it the room's inside)
  spacing: 0.5,          // meters between probes (or counts: [nx, ny, nz]); each axis gets at least 2
  blend: 0.5,            // meters of fade outside the box (default: the spacing)
  intensity: 1,          // scales the bounce light (an artistic control; 1 is physical)
  bias: 0.3,             // self-shadow bias, a fraction of the spacing (raise it if surfaces show dark blotches)
  update: 'dynamic',     // 'dynamic': probes keep updating (time of day, moving lights); 'once': bake, then freeze
  iterations: 48,        // updates per probe for a bake ('once')
});
gi.bake();          // bake again (after the scene or the lights changed), or reconverge a dynamic volume at once
gi.set({ intensity: 1.2 }); gi.enabled = false; gi.remove(); gi.stats();   // counts, probes, inside, relocated, updates
scene.rendering({ gi: { rays: 128, probes: 256, hysteresis: 0.98, distance: 40, lights: 8, bounce: 1 } });   // or false: off
```

| `rendering.gi` | Meaning | Default |
|---|---|---|
| `rays` | rays per probe per update (16 to 224), plus 32 fixed rays for relocation and classification | quality |
| `probes` | probes updated per frame, round robin over every volume | quality |
| `hysteresis` | how much of the last value each update keeps (0.98: an average of about 100 updates; after a restart updates average evenly until they reach it) | 0.98 |
| `change` | a probe whose average light changes by more than this fraction in one update keeps half the history, and one whose light changes more than 4x drops it (fast reaction to a switched light) | 0.5 |
| `distance` | the longest probe ray in meters (beyond it the sky is seen) | 40 |
| `sharpness` | exponent of the distance moments' lobe | 50 |
| `lights` | local lights traced with shadow rays at each hit; more lights in range are sampled at random | 8 |
| `bounce` | how much of the volumes' own light feeds the next bounce (1 physical, 0 one bounce only) | 1 |
| `relocate`, `classify` | move probes out of walls and away from surfaces; turn off probes stuck inside geometry or enclosed (a lamp shade) | true |
| `settle` | full sweeps after a restart: the first half replace the probes' light outright (so stale light, a day's sun at night, cannot linger in the bounces), the second half average; screenshots and `engine.idle()` wait for them | 32 |

| Quality | `rays` | `probes` per frame |
|---|---|---|
| low | 64 | 64 |
| medium | 96 | 128 |
| high | 128 | 256 |
| ultra | 192 | 512 |
| max | 224 | 4096 |

How it works:

- **Probes** sit at the centers of the volume's cells. Each update a probe traces `rays` rays in a spherical Fibonacci pattern rotated at random every frame, closest hit, through the same ray world as ray-traced shadows (`engine/render/raytrace.js`; it loads and builds on its own: no ray tracing setting is needed, and it runs at every quality). A hit is lit like the path tracer lights it: the sun and the extra directional lights with a shadow ray, local lights in range (point and spot, their falloff and cone) with a shadow ray each, the material's emissive, the albedo from the material atlas, and the light the volumes already hold at that point (multiple bounces converge over updates; outside the volumes the sky ambient). A ray that escapes sees the sky (scaled like the raster sky light) or the ground bounce below the horizon. Two-sided materials (`doubleSided`) are lit on both faces; a back face of a one-sided surface means the probe is inside something.
- **Blend:** one workgroup per probe turns its rays into an 8x8 octahedral map of irradiance (cosine-weighted) and a 16x16 map of the mean distance and squared distance to the nearest surface (a lobe of `sharpness`), each texel blended with its history by `hysteresis` (after a restart, see Updates). History lives in storage buffers (f32); an rgba16f atlas with a one-texel border per tile is what shading samples.
- **Relocation and classification:** 32 fixed rays per update find back faces and close surfaces: a probe whose rays see more than a quarter back faces is inside a wall and moves through the nearest one; one closer than a fifth of the spacing to a surface moves away; offsets stay within 0.45 of the spacing. A probe still inside, or enclosed (more than half its rays hit within half the spacing, the inside of a lamp shade), is turned off and shading ignores it.
- **Shading:** each pixel inside a volume (and in its `blend` margin) takes the 8 probes around it, weighted by trilinear position, a smooth backface term and a Chebyshev visibility test against the distance moments (so light does not leak through walls: the probes on the other side of a wall see it close), from a point biased along the normal and toward the viewer by `bias`; the probes' irradiance is blended in square-root space (a very bright probe, inside a lamp, cannot dominate), then multiplied by the material's AO and the AO in use (GTAO or ray-traced). Rough reflections take the volume's irradiance in the reflected direction where no reflection probe or SSR answers. Diffuse indirect light inside volumes does not use ambient volumes (the probes already hold the room's darkness). The same code runs at every quality and with ray-traced shadows and AO, so the tiers agree on the light; only the AO differs.
- **Updates:** `probes` per frame, round robin. A new volume, `bake()` and any jump in the light (lights added or removed, the sun turning more than 8 degrees or changing brightness by 2x, the sky light by 1.5x) restart every probe: `settle / 2` sweeps that replace the stored light (each one adds a bounce, so the field converges geometrically and old light dies out), then even averaging up to `hysteresis`; screenshots and `engine.idle()` wait until every probe has had `settle` sweeps; reflection probes are baked again once the volumes have settled after such a change. With `update: 'once'` a volume stops after `iterations` updates per probe and costs nothing more until `bake()`.

Tools: debug views `gi` (each surface's indirect diffuse light alone, on white) and `giprobes` (the lit scene with every probe as a small sphere shaded by its irradiance; probes turned off are red, relocated ones drawn where they moved), `?debug=gi`, `engine.debugView('gi')`. `engine.rendering().gi` (also `info().rendering.gi`): settings, probes, rays per frame, atlas, memory, `settled`, and per volume counts, spacing, `updates` (sweeps since the last restart), `active`, `inside` (turned off), `relocated`, `maxOffset`. `profile` lists `giTrace` and `giBlend`. URL parameters `gi=0|1`, `girays=128`, `giprobes=256` override the game's choice for A/B comparisons (`shot --query "gi=0"`).

Cost (Chrome, MacBook Air M1, 1280x720, a 3.7 x 2.6 x 4.4 m room, spacing 0.5: 315 probes, sun through the window): medium (96 rays, 128 probes a frame, 16 k rays) trace 0.6 to 0.8 ms and blend 0.35 ms; high (128 rays, 256 probes, 41 k rays) trace 2.2 ms and blend 0.9 ms; all 315 probes with 224 rays a frame (81 k rays) trace 3.8 ms and blend 1.7 ms. Shading reads the volumes in the main pass for about 1.8 to 1.9 ms more at either quality (8 probes, 24 texture reads per pixel). Whole frame: medium 5.3 to 7.8 ms, high 6.4 to 10.6 ms. Rays cost what diffuse rays cost (Ray tracing, below): larger or denser scenes trace slower, and the cost follows `rays` times `probes`, so a game lowers `probes` (the light then follows changes over more frames) or bakes once. Memory: 3 MB for the room (atlas 512 x 512, history, ray buffer); about 9 KB per probe plus 4 KB per probe updated per frame. Up to 8 volumes and 32768 probes.

Limits: a probe grid does not see detail smaller than its spacing (contact darkening under a chair is the AO's job); thin walls need probes on both sides and a spacing larger than the wall is thick; probe noise from small bright openings (a window seen from far) shows as slow, soft blotches on smooth walls: more `rays`, a higher `hysteresis` or a bake with more `iterations` smooth it. Geometry the ray world does not hold (grass blades, particles, water, transparent surfaces) neither blocks nor reflects bounce light. Devices with fewer than 17 sampled textures per shader stage cannot bind the atlas; there surfaces keep the sky ambient and `stats().supported` is false.

## Path-traced reference view

A progressive path tracer of the same scene, for agents to compare the real-time image with ground truth and judge lighting and materials (offline, not for play): `?debug=pathtrace` (live: one sample per pixel each frame, starting over when the view, the sun, the lights or the scene change), `motor shot --pathtrace 256 [--bounces 4] [--split 0.5]` (raster on the left of the split), `motor view ... --pathtrace 256` (every picture of a sheet traced), and `await window.engine.pathTrace({ samples, bounces, split, clean })` (pauses the game, returns `{ samples, msPerSample, clean, convergence }`; also `info().pathTrace`).

- **Same surfaces:** each picture first renders the raster albedo, roughness, metallic and normal views (the material shaders themselves, so layers, masks, vertex colors and normal maps are exact) and uses them where a camera ray first lands, unless the traced surface disagrees (silhouettes). Deeper bounces read each material's atlas layer (base texture, constants, vertex color; layered and terrain materials by their average color). `primary` in the result says which was used.
- **Same light:** the sun (cone of the shadow `softness`, any-hit shadow rays), the sky texture (diffuse bounces scaled by `sky.ambient`, glossy ones by `sky.reflections`, as the raster shading does), the ground bounce below the horizon, local lights (one sampled per bounce, the raster falloff and cone, hard shadows), emissive surfaces; the height fog of the raster image on top; exposure, bloom, tone mapping and the game's effects after it as usual. Up to `bounces` (4) with Lambert and GGX lobes sampled by their weight and Russian roulette after two.
- **Not traced:** particles, grass blades, water, transparent surfaces (glass is skipped), translucency of leaves, wind sway; where a camera ray reaches the sky the raster sky is kept.
- **Convergence:** at 16, 32, 64... samples the average is compared with the one at half the samples (`change`, mean relative difference in %); it is `clean` below 4%. The tracer dispatches bands of rows, as many per frame as fit about 50 to 120 ms, so the GPU never stalls the machine. Sandbox start view, 1280x720, M1: 256 samples in 21.5 s (84 ms a sample), change 3.5% (clean). Stress scene, 1280x720: 490 ms a sample, 64 samples in 31 s (change 7.4%); about 512 samples (some 4 minutes) to clean. Long runs through the CLI session may need `--fresh` if a command passes 5 minutes.

## Ray tracing


WebGPU has no hardware ray tracing, so rays are traced in compute shaders over bounding volume hierarchies in storage buffers (`engine/render/raytrace.js`, `bvh-worker.js`, `shaders/raytrace.js`). It drives the ray-traced sun shadows and ambient occlusion above and the path-traced reference view (below), and the debug views `rt`, `rtdepth`, `rtheat`, `rtao`, `rtshadow` (tools.md). The module loads only when a game turns ray tracing on or a ray tracing view, `rayTracing()` or `rayBench()` asks for it; the game build carries it in the lazy bundle, fetched only then.

- **Bottom level, one per mesh:** the mesh's vertices and indices are read back from the GPU once, and a binned SAH tree (16 bins on each axis, leaves of up to 4 triangles where the SAH says so, depth at most 44) is built in up to 4 workers. Nodes are 32 bytes (box, then the left child, whose sibling is next to it, or the first triangle and the count); triangles are 48 bytes, sorted by leaf: one corner and two edges for the intersection test, with the three vertex normals packed in their spare words (octahedral, 16 bits a component); beside each triangle 24 bytes of attributes (the first corner's uv, the two others as half-float offsets, the average vertex color). About 1.1 nodes per triangle: about 102 MB per million triangles. The level drawn is level 0; impostor quads are left out (the real meshes behind them are in).
- **Alpha-tested cutouts** (`alphaTest` materials with a texture: leaves, grass cards, fences) are tested in traversal: each such material gets a layer of a material atlas (256 x 256 per material, its albedo with alpha and its orm and emissive, resampled from the material's own textures on the GPU and redone when they change), and a candidate hit on its triangles reads the alpha at the hit's uv (scaled like the material's) and is skipped below the cutoff, so rays pass between leaves. It costs what it saves in truth: on the stress scene (36.7 k of 48 k copies alpha tested) shadow rays 14.6 to 21 ms, primary 22 to 28 ms at 1280x720, against solid cards that shadowed whole crowns. `rt.alphaTest = false` traces them as solid cards (A/B).
- **Skinned meshes** are in the ray world in their current pose: each skinned copy gets its own copy of its mesh's tree (built once from the bind pose, with each node's parent and the leaf list), and each frame one compute pass skins its triangles from the joint palette the renderer already uploaded and a second refits its boxes bottom up (atomics, as the top level); the top level reads every copy's box from its root, so it follows the pose. Sandbox, 25 walking characters and creatures, 66.6 k triangles: 0.32 ms a frame for both passes on the M1. Copies unused for 60 frames give their space to the next copy of that mesh.
- **Per-copy ray flags:** each copy carries its material's flags (casts shadows, as `castShadow` decides for the raster shadows; opaque or transparent; alpha tested, with the atlas layer), so shadow rays skip what casts no shadow and other rays skip transparent surfaces.
- **Top level, over every drawn copy:** world boxes and inverse matrices per copy on the GPU, then a tree whose shape comes from a binned SAH built in a worker (32 bins, from the copies' boxes read back once) and whose boxes are refit on the GPU every frame (atomics, bottom up). While the worker builds (sandbox 293 copies: 4 ms; stress 48 k copies: 216 ms of worker time, none on the main thread), and whenever the set of copies changes, the GPU builds a linear tree at once (30-bit Morton codes, bitonic sort, Karras' radix tree: 1.1 to 1.3 ms at 48 k copies), so rays never wait. With moving copies, the SAH shape is built again every `rt.sahEvery` frames (120) and refit meanwhile. The SAH shape nearly halves the surface area cost (stress: 54 to 29.8; sandbox 5.5 to 2.6) and traces 1.3 to 1.6 times faster than the linear tree where copies overlap. `rt.tlasMode = 'lbvh'` keeps the linear tree only (A/B). Nodes are 64 bytes holding both children's boxes. `rt.minSize` (meters) leaves copies smaller than that out of the ray world.
- **Traversal:** one thread per ray, a stack of 48 entries per level, nearest child first, closest hit or any hit; the ray enters a copy by its inverse matrix; a ray mask selects copies by their flags. Misses return at once on empty sky.

`await window.engine.rayBench()` measures it on the current view. Chrome, MacBook Air M1, 1280x720, three views per scene (start, turned around, looking down), SAH top level:

| | Sandbox: 268 copies, 1.6 M triangles in view (0.56 M distinct) | Stress: 48 k copies, 10.2 M triangles (0.91 M distinct) |
|---|---|---|
| Primary rays | 109 to 149 Mrays/s (6.2 to 8.4 ms) | 51 to 103 Mrays/s (8.9 to 18 ms) |
| Diffuse rays (incoherent, unbounded, closest hit) | 55 to 89 Mrays/s | 12 to 17 Mrays/s |
| AO rays (1 m, any hit) | 120 to 200 Mrays/s | 68 to 108 Mrays/s |
| Sun shadow rays (any hit) | 114 to 226 Mrays/s | 51 to 85 Mrays/s |
| Top level on the GPU | rebuild 0.1 ms, refit 0.04 ms | rebuild 1.1 ms, refit 0.36 ms (LBVH primary rays 31 to 80 Mrays/s) |
| Bottom level build | 0.56 M triangles: 1.7 to 2.6 s of worker time, 0.6 to 1.1 s wall with 4 workers | 0.91 M triangles: 1.5 to 2 s, 0.4 to 0.55 s wall |
| Memory | 45 MB | 69 MB bottom level, 9 MB top level |

What it costs per feature on the M1, as milliseconds per million rays (a 1280x720 frame is 0.92 M pixels, 0.23 M at half resolution; secondary rays start only from pixels with geometry): sun shadows 4.4 to 8.8 ms in the sandbox and 12 to 20 in the stress scene; AO of 1 m 5 to 8.3 and 9 to 15; mirror reflections about the primary cost (6.7 to 9.2 and 10 to 20) over the reflective pixels, glossy ones nearer the diffuse rate (11 to 18 and 59 to 83), plus hit shading; diffuse global illumination with probes at the diffuse rate, so 128 k probe rays a frame cost 1.5 to 2.5 ms in the sandbox and 8 to 10 ms in the stress scene; a path-traced reference with three bounces about 60 ms per sample in the sandbox and 250 ms in the stress scene (256 samples in 15 s to a minute: fine offline). Denoising is not measured yet (a spatiotemporal denoiser of this size usually costs 1 to 2 ms). Software ray tracing is bound by compute and memory latency, so it scales roughly with a GPU's FP32 throughput and bandwidth: an M1 Pro about 2 times, an M1 Max, M3 Max or RTX 3060 4 to 5 times, an RTX 4080 12 to 15 times (estimates from those figures, not measured). WebGPU cannot reach RT cores, so the hardware ray tracing speedup does not apply.

Not done yet (PLAN 4.8): streamed cells (bottom levels of removed meshes stay in memory), a level of detail chosen for rays, hit shading for reflections (diffuse global illumination shades its hits from the material atlas: base textures only, Irradiance volumes above), and Safari measurements (its automation did not start here).

## Costs (Chrome, M1, 1280x720)

Measured with `profile` on the sandbox gallery (`games/sandbox/render-test.js`) and the stress scene; see `ENGINE.md` section 10 for the current numbers. Rough guide: TAA about the same as MSAA or cheaper (prepass plus resolve, against 4x multisampled shading), AO about 0.5 to 1 ms at half resolution, SSR 0.3 to 1.5 ms by how much glossy surface is on screen, each glass copy one draw (plus a frame copy when it refracts over another), clustered lights cheaper than any loop beyond a handful of lights, light shadows only for the tiles drawn that frame.
