# Capabilities: everything the engine offers a game

One catalog of what exists, so nobody builds what the engine already does or misses a tool that would raise the quality. Each row: what it is, when to use it (and when not), where to start, its default, its cost on the reference machine when measured, and the page with the details. Read this page once when planning; read the linked section before using a feature.

Costs are GPU or CPU milliseconds on the low-end reference (MacBook Air M1, Chrome, 1280x720, quality medium unless said), from the linked docs; a stronger GPU pays less. "Gap" marks something missing or not measured. Every costly feature is a setting the game can offer its players (`agents/knowledge/game-design.md`, settings); `motor profile` measures each one in the game's own scene.

## How to switch things

- `scene.rendering({...})` chooses rendering features (in `setup`; at runtime it switches without a hitch once pipelines compile). `window.engine.setRendering` does the same from tools; URL parameters (`aa`, `ao`, `ssr`, `contact`, `rt`, `rtscale`, `gi`, `res`, `upscale`, `fogcull`, `shadowcull`, `meshlets`, `culling`, `hzb`) override the game for A/B (tools.md).
- `scene.environment({...})` sets sky, sun, fog, wind, exposure and grading (scene.md, Environment).
- Player-facing settings for a game's own menu, auto-tune to a frame rate and a frame cap: `scene.settings`, `scene.performance` (below, Performance and settings); `?autotune=60`, `?cap=30`, `?watch=1` try them on any scene.
- Quality levels `low`, `medium`, `high`, `ultra`, `max` set how each feature runs: keys 1-5, `?q=`, `--q`, `engine.setQuality` (rendering.md, Quality levels). `max` is the reference, not a player setting.
- Everything is off until the game asks, except what is listed as on by default below.

## Rendering and lighting

| Capability | What, when (and when not) | Entry point | Default | Cost (M1) | Details |
|---|---|---|---|---|---|
| PBR shading | Metal/roughness, normal maps, specular, sheen, translucency for thin sheets, emission | material spec | on | | assets.md, Materials |
| Async pipelines | Every shader variant compiles behind loading; later ones in the background, never a stall | automatic | on | load 0.1-0.7 s compiling | rendering.md, Pipelines |
| Render resolution | Render at a fraction, a pixel count or a frame-time target; offer it as a player setting | `rendering.resolution` (`0.75`, `{ pixels }`, `{ frameMs, min, max }`) | the display's own pixels at every quality (render scale 1, Retina included) | follows pixels | rendering.md, Resolution and upscaling |
| Upscaling | `browser` (free, soft), `sharp` (Catmull-Rom plus sharpening), `temporal` (TAAU: render at 0.6-0.7 and rebuild display detail) | `resolution.upscale` | `browser` | sharp 1-2 ms at 2880x1800 | same |
| Anti-aliasing | MSAA (edges, no ghosting) or TAA (shading aliasing, foliage; needs motion vectors, softer) or none | `rendering.antialias` | `msaa` | TAA about MSAA's cost or less | rendering.md, Anti-aliasing |
| Sun shadows | Cascades, contact-hardening soft penumbra from the sun's size, cached when nothing moved | `rendering.shadows { samples, blockers, softness, distance, split, cache }` | on; taps by quality; `cache` off; casters culled against what the view can receive (`?shadowcull=0` for A/B) | filter about 2 ms at 2160x1350, with TAA half the filter taps and two thirds of the search, umbra and back faces skip it, nothing while the sun is down; receiver culling: stress forest shadow triangles -31% | rendering.md, Sun shadows |
| Contact shadows | Screen-space shadow where thin things meet surfaces (feet, legs, cups); sun and shadowed local lights | `rendering.contactShadows`, light `contactShadow` | off (the viewer turns it on) | 14 depth reads a lit pixel; local 1.0-1.6 ms | same; rendering.md, Local lights |
| Local lights | Point and spot, hundreds, clustered; `flicker`; assets can carry lights | `scene.light`, asset `lights` | none placed | cheaper than any loop past a handful | rendering.md, Local lights; scene.md |
| Local light shadows | Atlas tiles for the most important lights in view, soft from the light's `radius`, drawn only when something moved | light `shadow: true`, `radius`, `shadowBias`; `rendering.localShadows` | off per light; radius 0.05 m | filter 0.1-3 ms by penumbra area; none on pixels facing away from the light or outside its cone | rendering.md, Soft shadows of local lights |
| Ambient volumes | Less sky light and sky reflection inside a box; where an irradiance volume covers (the default camera cascades), its diffuse part comes from the volume instead | `scene.ambientVolume` | none | negligible | scene.md, Local lights and interiors |
| Bounce light (irradiance volumes, DDGI) | Diffuse GI: interiors lit through openings, color bleeding, time of day. Camera cascades follow the camera with no setup; place volumes for finer or baked light | `rendering.gi`, `gi.camera`, `gi.gather`, `gi.idle`, `scene.irradianceVolume({ update: 'once' })` | on (camera cascades, screen-space gather, budgeted updates) | probes traced only where light changed (none in a still scene under a still sky; entering probes, movers and changed lights first, a trickle for cloud drift); the screen-space gather replaces the per-pixel lookup (sandbox high, 1280x720, M1 under load: gather 1.5-2.3 ms, trace and blend 0.6-2 ms with moving things in view; was trace 5.6 + lookup 4.5 + ray world 1.4 ms); turns the prepass on when nothing else does | rendering.md, Irradiance volumes |
| Ambient occlusion (GTAO) | Contact darkening of indirect light; screen space, misses what the screen hides | `rendering.ao { intensity, radius, thickness }` | off; off at low | about 1.6 ms high (rough) | rendering.md, Ambient occlusion |
| Reflection probes | Baked parallax cube maps for rooms; rebake after lights change | `scene.reflectionProbe`, `probe.bake()` | none | bake about 6 scene renders | rendering.md, Reflections |
| Screen-space reflections | Glossy reflections of what is on screen; pair with a probe indoors | `rendering.ssr` | off; off at low | 0.3-1.5 ms | same |
| Water | Plane with depth color, shore foam, planar reflection (culled, skipped when no water shows) | `scene.water` | none | reflection pass 4-7 ms in the stress lake | scene.md |
| Glass and liquids | Sorted transparency, refraction by `ior` and `thickness`, Fresnel, frosted by roughness | material `opacity`, `transmission` | opaque | one draw a copy, plus frame copies by quality | rendering.md, Transparency |
| Atmosphere and sky | Physical sky (any planet's air), twilight, sun disk, up to 3 directional lights (moons, two suns), sky hook WGSL, `glow` that lights the world (stars, airglow) | `environment.atmosphere`, `sunDisk`, `directional`, `renderer.setSky` | Earth's clear air | Gap: not measured | scene.md, Sky tools |
| Night sky | No built-in stars or moon: the game draws them with the sky hook and a `directional` moon (`games/sandbox/night-sky.js`) | sky hook, `glow` | dark night | | scene.md, Sky tools |
| Clouds and sky light | Cloud layer that dims and greys the light, moving cloud shadows | `environment.clouds`, `cloud { thickness, opacity, color, pattern }` | clouds 0.45 | six noise reads a sunlit pixel | rendering.md, Sky light under clouds |
| Exposure | Auto exposure (histogram, keeps night dark) or a fixed exposure; night vision in the tone map | `environment.autoExposure`, `exposure`, `nightVision`; `engine.exposure()` | auto | Gap: not measured | scene.md, Exposure |
| Tone map, grading, bloom | ACES with a toe, saturation, contrast, warmth, vignette, bloom | `environment` | neutral, bloom 0.06 | about 0.3 ms bloom, 0.3 ms tone map (stress, high, 1280x720) | scene.md, Environment; rendering.md, Post chain |
| Device tuning | Requests `shader-f16` (available to shaders, none uses it yet) and uses transient attachments (MSAA color and depth with no memory on tile GPUs) when the device has them, `storeOp: discard` for what is not read later; by detection, never by vendor; the image does not change | automatic; `engine.rendering().device` | on where supported | Gap: not measured | rendering.md, Device tuning by capability |
| Post effects | The game's own full-screen WGSL passes (hurt tint, underwater, stylized) | `renderer.setEffects` | none | about 0.2 ms each at 1080p | scene.md, Post effects |
| Height fog | Fog with height falloff and aerial perspective | `environment.fog { density, heightFalloff, height, max, color }` | density 0.0025, max 0.92 | | scene.md, Environment |
| Volumetric fog and light | Froxel medium lit by sun, sky and every local light with shadows: shafts, beams, mist; density hook in WGSL | `scene.volumetric` | off | 1.0 ms medium, 1.9 high (+ prepass about 1 ms if none) | rendering.md, Volumetric fog and light |
| Fog culling | Skips what the fog fully hides; image unchanged | `rendering.fogCulling`, `?fogcull=0` | on (acts only when fog `max` > 254/255) | saves; stress 38.7 to 30-37 ms | rendering.md, Fog culling |
| Particles | Stateless GPU particles (area, column, burst) with WGSL hooks | `world.create({ particles })` | none | `profile` `particles` | scene.md, Particles |
| Grass | GPU blades on terrain and `ground` materials: kinds, clumps, wind, benders, WGSL hooks, far tint | `scene.grass` | none | 1.5-2.7 ms (sandbox meadow) | rendering.md, Grass |
| Decals | Projected boxes onto any opaque surface (stains, puddles, footprints) | `scene.decal` | none | 0.1 ms for 16; needs Chrome or Edge (more than 16 textures) | rendering.md, Decals |
| Foliage | Translucent thin sheets, wind sway by vertex alpha, alpha-tested cards | material `translucency`, `wind`, `alphaTest` | off | `profile` `alphaTest` | rendering.md, Foliage |
| Impostors | Far static copies as baked octahedral cards, crossfaded | `scene.impostor(asset, { distance })` | off | bake at load | rendering.md, Impostors |
| Views and render targets | Another camera into a texture (monitor, mirror, minimap) or a screen viewport (split screen) | `scene.view` | none | 640x360 low monitor 2.9 ms GPU; `every: 2` halves it | scene.md, Cameras, views; rendering.md, Views |
| Selection outlines | Outline chosen objects (static, instanced copies, skinned, crowd members) in any color and width, optionally through walls and with a fill; exact-width antialiased edge drawn after tone mapping | `scene.outline({ color, width, hidden, fill }).add(id)` | none | one extra draw per outlined object plus two passes over its screen rectangle; Gap: not measured | rendering.md, Selection outlines |

### Ray tracing (software, WebGPU compute)

WebGPU has no hardware ray tracing; rays run in compute shaders over BVHs built in workers. It is a setting games offer their players, available on every machine, off by default. **Each ray-traced effect replaces its raster equivalent, never adds to it**: traced sun shadows replace the sun's shadow maps and contact shadows, traced AO replaces GTAO, traced reflections replace SSR, probes and sky below their roughness cutoff, traced bounce light replaces the irradiance volumes' and the sky's diffuse light. Traced refraction replaces the frame-copy refraction of glass, colored shadows replace the solid shadow of glass and translucent casters, traced translucency replaces the sky and volume light behind thin sheets. While the ray world builds, and whenever it is off, the raster tier draws, so the picture never lacks shadows.

| Capability | What, when (and when not) | Entry point | Default | Cost (M1, medium, scale 0.5) | Details |
|---|---|---|---|---|---|
| Switch | All seven effects (shadows, AO, reflections, GI, refraction, colored shadows, translucency) with the quality's defaults; R key toggles live; `rt=1` URL | `rendering.rayTracing: true \| false \| {...}` | off | | rendering.md, Ray-traced sun shadows, ambient occlusion, reflections and bounce light |
| Trace resolution | `scale` of the render resolution, `history` frames accumulated | `rayTracing.scale`, `history` | scale 0.5 low/medium, 0.75 high, 1 ultra and max; history 24 | cost follows traced pixels | same |
| Sun shadows | Penumbra from the sun's size, any-hit, alpha-tested leaves cut out; local and extra directional lights keep shadow maps | `rayTracing.shadows { rays, softness, distance }` | 1 ray (2 at max) | with AO: trace 2.4 + denoise 1.6 ms, frame equal to shadow maps + GTAO (sandbox); dense forest trace 16.8 ms | same |
| Ambient occlusion | Sees under and behind things the screen hides | `rayTracing.ao { rays, radius, intensity }` | radius 1 | shared with shadows | same |
| Reflections | Mirror and glossy below a roughness cutoff, hits shaded from their material with sun, lights, sky, fog; sees glass and the water plane; normal maps bend rays on smooth surfaces; water reflects by ray tracing instead of the planar pass | `rayTracing.reflections { rays, roughness, intensity, distance, history, water }` | rays 1 low/medium, 2 high/ultra, 4 max; roughness 0.5, distance 1000 | about 2-3 ms over shadows and AO (rough) | same |
| Local light shadows | Point and spot lights with `shadow`: traced, soft from the light's `radius`; the 4 nearest replace their shadow maps | `rayTracing.lights { count }` | count 4 | about one sun shadow ray per light (not measured) | same |
| Bounce light (GI) | Per-pixel diffuse bounce, replaces irradiance volumes and sky diffuse | `rayTracing.gi { rays, scale, intensity, bounce, lights, distance, history, clamp }` | rays 1, lights 2, distance 200, history 64; scale 0.25 low/medium, 0.35 high, 0.5 ultra and max | 5.2 ms at medium, sandbox start (M1, 1280x720) | same |
| Ray world | Every drawn copy, moved and skinned copies, vertex-hook and wind deformation near the camera; not grass, particles, water, transparent | automatic; `castShadow`, `rt.minSize`; transparent copies are seen only by refraction and colored shadows | | about 100 MB per million triangles | rendering.md, Ray tracing |
| Refraction (glass, liquids) | Traced through glass by `ior`: Beer-Lambert absorption by `color` per `thickness` in closed meshes, slabs of `thickness` for sheets, rough glass by GGX accumulated; replaces the frame-copy refraction where it covers | `rayTracing.refraction { bounces, distance, history }` | on with `true`; bounces 8, distance 1000, history 16 | Gap: not measured | rendering.md, Ray-traced refraction, colored shadows and translucency |
| Colored shadows | Sun through glass, films and translucent leaves or cloth, tinted per layer (stained glass on the floor, a bottle's patch, dappled green); needs traced sun shadows | `rayTracing.coloredShadows { layers, history, leaves }`; `castShadow: false` opts a glass out | on with `true`; layers 4, history 16, leaves off (costly: opt in on strong GPUs) | Gap: not measured | same |
| Translucency (thin surfaces) | Light from behind leaves, cloth, paper traced from the far side, replacing the raster sky and volume light there | `rayTracing.translucency { intensity, distance, history }` | on with `true`; distance 20, history 32 | Gap: not measured | same |
| Path-traced reference | Ground truth to judge light and materials (offline, never for play), denoised | `?debug=pathtrace`, `shot --pathtrace 256`, `engine.pathTrace()` | | sandbox 227 ms a sample at 1280x720 | rendering.md, Path-traced reference view |
| Path tracer as the top level | The path tracer is the picture, for screenshots and cinematics (still camera), never for play; accumulates to `samples` | `rendering.pathTrace: true \| { samples, bounces, clamp, denoise, emissive, sky }`, `rayTracing: 'pathtrace'`, `rt=pathtrace` | off; samples 256 | as the reference | rendering.md, Path-traced reference view |
| Measure | Rays per second per kind on the current view | `engine.rayBench()`, `engine.rayTracing()` | | | rendering.md, Ray tracing |

Limits now: normal maps bend only reflected rays (and only on surfaces smoother than 0.5); reflections do not show particles or grass; traced shadows cover the sun only; streamed cells keep their BVHs in memory (rendering.md, Ray tracing, Not done yet).

## Performance and settings

| Capability | What, when (and when not) | Entry point | Default | Cost (M1) | Details |
|---|---|---|---|---|---|
| Settings list | Every player-facing setting (quality, render scale, upscale, AA, each ray-traced effect, RT scale, shadows, contact shadows, AO, SSR, bounce light, volumetrics, textures, frame cap, pacing) with options, value, default, availability and measured cost; set, events, saved in localStorage under the game's key; no UI: the game draws its menu | `scene.settings` (`list`, `set`, `on('change')`, `persist(key)`, `measure`) | nothing changes until the game sets something | none | rendering.md, Player settings, auto-tune and frame pacing |
| Auto-tune | Hardware scores from a micro-benchmark (fill, compute, bandwidth, rays) times the engine's reference cost table (M1) give each feature's cost at each level; the pick is applied at once and playable, then corrected by the scene's own measured cost; resolution comes first: native display pixels at every level, every feature cut before it, dynamic resolution (floor 0.75) only as the last resort; stored per machine and game | `scene.performance({ target, auto })`, `perf.scores`, `perf.predicted`, `perf.cut()`, `?autotune=60` | off | first pick 1.1-1.3 s after ready; sandbox settled at high in 5.4 s, stress at low once its loading drains (22 s); 100% of frames on time | rendering.md, Player settings, auto-tune and frame pacing |
| Watch | Steps down during play when frame time drifts (ray tracing, then the costliest feature, then the level, and dynamic resolution only last) and back up slowly, never toggling | `performance({ watch: true })`, `?watch=1` | off | GPU timers kept on | same |
| Frame cap and pacing | Cap at 30 or 60 on whole display refreshes, even frame time; hitches counted with a cause; `spread` runs game work in slices under the frame budget | `performance({ cap, pacing })`, `settings.frameCap`, `?cap=30` | off, free pacing | none; `cap=30` held 33.33 ms, deviation 0.06 ms (sandbox, stress) | same |

## Geometry, culling and levels of detail

| Capability | What, when (and when not) | Entry point | Default | Cost (M1) | Details |
|---|---|---|---|---|---|
| Automatic LOD | QEM levels for every mesh over 300 triangles, cut by error, switched by projected pixels; built in workers, cached | material `lod` (`false` or options) | on | none at runtime | assets.md, Levels of detail |
| Instancing | Many copies of one asset cheaply (vegetation, rocks, props) | `scene.instances`, `kit.scatter` | | | scene.md, Scatter |
| GPU culling of static copies | Per-copy frustum, distance, terrain occlusion, LOD on the GPU for 16+ copies | automatic; `?culling=0` | on | compute about 0.2 ms; stress CPU 5.5 to 1.3-2.7 ms | rendering.md, GPU culling |
| Occlusion culling (Hi-Z) | Two-phase depth pyramid hides copies behind drawn things; needs a prepass (TAA, AO, SSR, contact, RT) | automatic; `?hzb=0` | on with a prepass | 0.2 ms; 31-42% fewer copies | same |
| Meshlets | GPU cluster culling for many copies of dense opaque meshes (tens of thousands of triangles); not for a handful or light meshes | material `meshlets: true` | off | culling 0.2 ms; 1,500 dense rocks 23 to 18 ms | rendering.md, Meshlets |
| Distance fade and tiny-object culling | Fade small detail out by distance; tiny copies skipped | material `maxDistance`; automatic | | `profile` `maxDistance` | scene.md, Performance budget |
| Regions | Batch a group apart so adding or removing it rebuilds only its batches | `add`/`instances` `region` | | a few ms per region rebuild | streaming.md, Regions |
| Runtime changes | Hide, restore or move one copy without a rebuild; swap an asset; free unused ones | `removeInstance`, `updateInstance`, `setAsset`, `releaseAsset` | | cheap | scene.md, Changing the world |

## Materials and textures

| Capability | What, when (and when not) | Entry point | Default | Cost | Details |
|---|---|---|---|---|---|
| GPU texture recipes | The game's WGSL per pixel at load: every surface. Default choice | `kit.tex(name, params, { module, seed })` | | milliseconds a 1024 set | assets.md, Procedural textures |
| Solid (3D) recipes | Pattern from the 3D point baked over the mesh atlas: grain round edges, veins through stone | recipe `solid: true`, `kit.tex(..., { solid: 'uv2' })` | | at load | same |
| JS recipes | Whole-image algorithms (flood fill, erosion); about 100x slower, cached | `(t, params) => {}` | | | same |
| Layered materials | Up to 8 coats by masks (vertex color, map, facing, altitude, noise, WGSL), height-blended | material `layers` | none | per pixel, per layer with weight | assets.md, Layered materials |
| Surface features | Anti-tiling (hex tiling), detail maps with their own size, parallax occlusion with self-shadow, baked maps, cubic magnification, variation | material `antiTiling`, `detail`, `parallax`, `bake`, `magnify`, `variation` | off (`magnify` cubic on layered) | antiTiling 3 samples; parallax up to `steps` reads | assets.md, Surface features |
| Trim sheets | One strip texture shared by many props | `trimSheet`, `kit.trim.map` | | memory saving | assets.md, Trim sheets |
| Terrain materials | Per-pixel layered terrain with splat masks, or the four-layer form | `scene.terrain(t, material)` | | four-layer form: 4 reads a layer above 8% weight, 2 under it or where the tile spans under 16 pixels (normal fades flat); triplanar reads only projections over 1% weight | scene.md, Terrain; rendering.md, Terrain and triplanar shading cost |
| Texture compression | BC blocks on the GPU, a quarter of the memory; faint blocks on gradients | `rendering.textures.compress`, material `compress` | off | | assets.md, Texture resolution and memory |
| Texture budget | Safety net that halves sets past the budget | `rendering.textures.budgetMB` | 384 / 1024 / 1536 / 3072 MB by quality | | same |
| Image textures | PNG, JPEG, WebP, KTX2 (BC, ASTC, ETC2) in any slot | `albedoMap`, `normalMap`, `ormMap`, `emissiveMap`, `kit.image` | | | import.md |
| Custom material shaders | WGSL vertex, surface and color hooks; 16 params, 4 extra maps | material `shader`, `params`, `maps` | | one pipeline per distinct shader | assets.md, Custom material shaders |
| Tangents | MikkTSpace, matching Blender and Substance | `mesh.computeTangents()` | derived per pixel | | rendering.md, Normal maps |

## Modeling and assets

| Capability | What, when (and when not) | Entry point | Details |
|---|---|---|---|
| Asset builders | `build(params, kit)` returns parts, colliders, lights, skeleton; same params, same result | `games/<g>/assets/<name>.js`, `scene.asset`, `scene.build` | assets.md |
| Primitives and mesh methods | box with bevel, extrude with eased bevels and fillets, lathe, sweep, deform, bend, twist, named parts | `kit.*` | assets.md, Mesh kit |
| Signed distance modeling | Organic and blended forms meshed with sharp features (roots, rocks, creatures, ornament) | `kit.sdf`, `await kit.sdf.mesh` | modeling.md |
| Mesh booleans | Exact cuts keeping uvs (doors, windows, architecture) | `kit.csg` | modeling.md |
| Automatic uvs | Charts, conformal flattening, atlas packing | `kit.unwrap` | modeling.md |
| Baking | Normal, AO and height from a detailed source onto a low mesh | `kit.bake` | modeling.md, Baking |
| Simplification | An asset's own low-poly variant | `mesh.simplify`, `kit.simplifyChain` | assets.md |
| Inspection | Open edges, non-manifold, degenerate, uv stretch, texel density | `kit.inspect`, `motor inspect`, `view --inspect` | modeling.md, Inspection |
| Reference tracing | A reference image measured at a known height (width and spans per height row, in meters) and compared with the model: orthographic overlay at true scale, outline compare with IoU and width per height band; orthographic named views; black silhouettes | `motor measure --image f --height 1.75`, `kit.reference.measure`, `view --reference '{json}'`, `--views ortho-front`, `--ortho`, `--silhouette` | modeling.md, Stylized low-poly characters |
| Ring loft (box modeling) | Cages of cross-section rings along a path: per-ring shape, size, rotation, offset, color; caps, open half rings mirrored and welded, one Catmull-Clark level, snap onto an SDF; limbs, torsos, tails, horns, handles | `kit.loft({ rings, sides, caps, mirror, subdivide, snap })` | modeling.md, Stylized low-poly characters |
| Mirror with welded seam | Clip on a plane, mirror the half, weld the centerline into one closed mesh | `mesh.mirror('x', opts)` | same |
| Planar faceting | Variational Shape Approximation: a surface cut into N planar facets (per part), corners on the planes' crossings, no slivers, closed; the low-poly look from any dense mesh; worker pool, cached (100k-triangle head to 90 facets about 3 s once) | `await kit.facet(mesh, { facets, featureWeight, colorWeight })` | same |
| Facet colors | Paint triangles by rule or palette; per-facet value, hue and saturation jitter | `mesh.paintFaces(fn, { palette })`, `mesh.jitterColors(opts)`, `mesh.facets()` | same |
| Volumetric skin weights | Bone distances measured inside the voxelized body: no bleeding between legs, arm and torso, fingers; worker pool (sandbox legs about 0.5 s) | `await kit.skinWeights(mesh, skeleton, { voxel, blend })` | same; animation.md |
| glTF/GLB import | Meshes, materials, node tree, skins, animations | `scene.asset('media/x.glb', { node, scale, collider })` | import.md |
| Plain data precomputed | Heavy `game.js` work shipped baked in the build | `scene.data(fn, params)` | build.md |
| Caches | Recipes, LODs, modeling jobs kept in IndexedDB across visits | `?cache=0`, `engine.clearCaches()` | tools.md |

Heavy modeling steps run in the worker pool and are cached; no randomness, no GPU, same mesh everywhere.

## Animation

| Capability | What, when | Entry point | Cost (M1) | Details |
|---|---|---|---|---|
| Tweens and keyframes | Any component property: doors, lifts, light pulses, camera moves | `scene.animate(entity, props, opts)` | one system | animation.md |
| Skeletal animation | GPU skinning, clips, cross-fades, 1D and 2D blends, state machines, inertialization, layers with masks, additive, root motion, events | `scene.skeleton(id)` | 10 µs a character; 200 walkers +2.65 ms GPU, 1.1-1.3 ms CPU | animation.md, Skeletal animation |
| IK | Two-bone, look-at chains, ground adaptation | `anim.ik`, `anim.lookAt` | | animation.md, IK goals |
| Foot placement | Every humanoid stays grounded on uneven terrain and props without per-clip work: rays from four sole points (from the skin) under each foot into the physics world, two-bone leg IK, the foot fitted to the ground (clamped tilt), pelvis lowered by the largest drop, planted feet adapt and swinging feet only stay out of the ground (clip contacts, or detected); same at any frame rate, saved in snapshots; works with clips, blends, layers, `onPose` and root motion. Off for creatures unless given legs (`ground`); turn off when climbing, swimming or ragdolling | automatic for humanoids (`scene.engine.skeletal.footPlacement`); `anim.footPlacement(opts \| false)`; `anim.ground(name, { legs, pelvis, heightAt })` | 11 µs a character update (rays 4 µs); 100 walkers updated every frame +1.1 ms CPU; skipped off screen and under about 30 px, rays reused while a foot stays put and at low update rates | animation.md, Foot placement |
| Pose hook | Edit joints after blending (procedural motion, physics-driven joints) | `anim.onPose` | | animation.md |
| Skeletons from code | Joints, automatic weights, code clips | `kit.skeleton`, `kit.autoWeights` | | animation.md, Skeletons from code |
| Foot contacts and foot-lock | Contact markers in clips (or found from the clip); planted feet pinned in world space while the contact holds, blended out at lift-off: no skating when the game's speed differs from the clip's stride, on turns, with pelvis bob | `contacts` in `kit.clip`, `kit.contacts(clip, skel, feet)`, `anim.contact(joint)`, `anim.footLock(name, { legs })` | lab walker moved 40% slower than its clip: slide 12.7 to 0 cm per contact | animation.md, Foot contacts and foot-lock |
| Spring bones | Secondary motion on joint chains (hair, beards, scarves, ears, tails, bags, tools): exact damped spring, same at any frame rate, angle limits, sphere colliders, gravity and wind | `anim.spring(name, { joints, frequency, damping, gravity, limit, colliders })` | Gap: not measured (a few µs per joint) | animation.md, Spring bones |
| Pose library and mirroring | Named poses as data, mirrored left/right by joint name in model space (exact for any symmetric rig), clips from a timing chart (smooth, linear or stepped), mirrored clips with their contacts | `kit.poses(skel, specs)`, `lib.mirror`, `lib.clip({ timing })`, `kit.mirrorClip`, `kit.mirrorPose` | none at run time | animation.md, Pose library |
| 2D blend spaces and state machines | Clips on a plane of two parameters (gradient-band weights, phase-synced); a machine per layer with conditions, exit times, fades or inertialization; a loaded or aiming layer is a second machine on a masked layer | `anim.blend2d(points, { params })`, `anim.machine({ states, transitions, layer })` | one sample per weighted clip | animation.md, 2D blend spaces and state machines |
| Inertialization | Instant switch to the new animation with the old pose's offset and velocity decayed on a quintic: no double evaluation, no mushy cross-fade | `inertialize: seconds` on `play`, `blend`, `blend2d`, machine transitions | one pose copy per update | animation.md, Inertialization |
| Gait generator | Procedural stepping for any number of legs: phases, duty factor, swing arc, landing ahead from the body's velocity, pelvis bob and roll, settles when the body stops | `anim.gait(name, { legs, stride, duty, stepHeight, bob, roll, pelvis })` | Gap: not measured (one two-bone solve per leg) | animation.md, Gait generator |
| Animation LOD | Update rate by screen size | `engine.skeletal.rates` | automatic | animation.md, Performance |
| GPU crowds | Hundreds or thousands of skinned members that only play clips: clips baked once, poses evaluated and cross-faded on the GPU into the joint palette, no CPU work per member; not for layers, IK, events | `scene.gpuAnimation(asset, { clips, fps })`, `add`, `play` | Gap: not measured (one compute pass, joints x members threads) | animation.md, Crowds on the GPU |

Not yet: morph targets, cloth and hair, ragdolls (roadmap.md).

## Physics

| Capability | What, when | Entry point | Default | Cost (M1) | Details |
|---|---|---|---|---|---|
| Collision world | Every solid thing: asset colliders, terrain, bodies, characters; box, cylinder, sphere, capsule, hull, mesh, heightfield, plane | `scene.physics`, asset `collider` | | ray among 11 k colliders 14 µs | physics.md |
| Queries | Ray, shape cast, overlap with layers and masks | `raycast`, `castShape`, `overlap` | | | physics.md, Queries |
| Rigid bodies | Dynamic and kinematic, sleeping islands, catch-up cap with interpolation | `add(..., { body })`, `ph.body` | 60 Hz, 4 substeps | 300 bodies 2.8 ms | physics.md, Bodies |
| Fast bodies | Continuous collision for projectiles and thrown things | body `ccd: true` | off | | physics.md, Bodies |
| Joints | Hinge, point, fixed, distance with limits | `ph.joint` | | | physics.md, Joints |
| Triggers | Enter and exit callbacks | collider `trigger`, `onEnter`, `onExit` | | | physics.md, Triggers |
| Character controller | Capsule with steps, slopes, snapping, pushing; for the player and NPCs | `ph.character` | step 0.35, slope 50 | | physics.md, Character controller |

Physics costs nothing while there are no bodies or characters. Not yet: vehicles, ragdolls.

## Navigation

| Capability | What, when | Entry point | Cost (M1) | Details |
|---|---|---|---|---|
| Navmesh | Baked in workers from the collision world (terrain triangulated in the worker too); agent sizes, areas and costs, off-mesh links, streamed `around` | `scene.navmesh` | full bake 24 ms (sandbox) | navigation.md |
| Paths | A* with string pulling, partial paths, filters per query; sliced searches spread over frames; wall segments near a point | `nav.findPath`, `pathSearch`, `walls`, `nearest`, `raycast`, `moveAlong` | 0.1-0.5 ms across the sandbox | navigation.md, Queries |
| Crowds | Avoidance of each other and of walls (agents keep a margin and steer away instead of sliding), sliced path searches within a per-frame time and node budget, cached corners, re-plan on rebuild | `nav.crowd({ walls, wallMargin, wallHorizon, budget, nodeBudget })` | 200 agents 0.8 ms median, walls about 0.2 ms of it; p99 about 3 ms while carving, bounded by `budget` | navigation.md, Crowds |
| Carving and rebuilds | Moving obstacles and changed tiles rebuilt in workers | `nav.obstacle`, `rebuild` | 2.6 ms a tile in a worker | navigation.md, Rebuilding |

Behaviors (patrols, enemies) are game code.

## Input

| Capability | What, when | Entry point | Details |
|---|---|---|---|
| Actions and bindings | Game actions bound to keyboard, mouse, gamepad, touch, virtual controls; code reads actions, never keys | `scene.input.actions` | input.md |
| Contexts | Menus over play, driving, a stack | `input.context`, `push`, `pop` | input.md, Contexts |
| Rebinding | Runtime rebinding with save and load | `input.listen`, `bind`, `saveBindings`, `loadBindings` | input.md, Rebinding |
| Prompts | The glyph for the last-used device (glyphs are the game's) | `input.prompt`, `prompts` | input.md, Prompts |
| Devices | Pointer lock, raw mouse, gamepad dead zones, rumble, touch gestures | `input.mouse`, `pads`, `touches`, `rumble` | input.md, Devices |
| Headless | Inject input for scripted checks | `input.inject`, `engine.simulate` | input.md, Driving it headless |

## Audio

| Capability | What, when | Entry point | Details |
|---|---|---|---|
| Sound recipes | The game's sounds rendered once from DSP code (in a worker for long loops), normalized by LUFS | `scene.audio.define`, `scene.sound`, `audio.play` | scene.md, Sound |
| DSP toolkit | Filters, band-limited oscillators, noise, envelopes, modal synthesis for impacts, granular, shaped noise | `dsp` in `render(p, rng, dsp)` | scene.md, Sound |
| Effects and rooms | EQ, compressor, limiter, saturation, delay, convolution reverb with game-made rooms | `dsp.chain`, `dsp.ir.room` | scene.md, Processing, rooms and mixing |
| Mixing | Buses, sends, ducking, snapshots, meters, safety limiter | `scene.audio.bus`, `snapshot`, `apply`, `meter` | same |
| Spatial | Two-ear HRTF cues, air absorption, Doppler, occlusion by rays, reverb zones | `scene.sound({ position \| entity })`, `audio.zone` | same |
| Sound files | WAV, MP3, M4A, FLAC (Ogg and Opus not in older Safari) | `scene.audio.load` | import.md, Sound files |
| Offline mix | A whole scene rendered and measured in Node | `renderMix`, `motor audio` | tools.md, Judging sound |
| Music | Beat clock with sections of stems started on the same sample, transitions on beat, bar or section end with stingers and fades, states and params that set stem levels, beat and bar callbacks scheduled ahead; off until the game makes one; a gain node per stem | `scene.audio.music(spec)`, `play`, `set`, `param`, `on`, `next` | scene.md, Music |
| Variation | Pitch, volume and timing spread per play, recipe takes, pick groups without repeats, layers; seeded | recipe or `play` `variation`, `{ pick }`, `layers`, `scene.audio.seed` | scene.md, Variation, loop points and streaming |
| Loop points and timing | Intro then a sample-accurate loop region; WAV `smpl` loops read; exact start times | `loopStart`, `loopEnd`; `play(name, { when, delay })` | same |
| Streaming | Long recordings played while they download, through the same buses and spatial graph; start and loop timing not sample accurate | `scene.audio.stream(name, path, opts)`, `load(..., { stream: true })` | same; import.md |


## Worlds, cameras and views

| Capability | What, when | Entry point | Default | Details |
|---|---|---|---|---|
| Terrain | Heightfield with chunks, exact collision, layered per-pixel material | `kit.terrain`, `scene.terrain` | flat ground plane | scene.md, Terrain |
| Scatter | Poisson placement with density and height | `kit.scatter` | | scene.md, Scatter |
| Streaming | Cells around the camera at levels of detail, built in workers, placed within a budget | `scene.stream` | off | streaming.md |
| Floating origin | Exact rendering hundreds of kilometers out | `scene.origin` | auto past 1024 m | streaming.md, Floating origin |
| Controllers | Built-in first-person walker and fly camera, or the game's own controller object | `scene.player`, `scene.controller` | first person | scene.md, Cameras and controllers |
| Camera | Perspective or orthographic, roll, viewport, oblique clip plane, inspection zoom | `scene.camera`, `engine.camera.zoom` | perspective | scene.md, Cameras, views and render targets |
| Picking | Ground, collider and ray under a screen point | `scene.pick.*`, `engine.pickPixel` | | scene.md; tools.md |
| World to screen | Where a point or an entity falls on screen, in CSS px, with depth, pixels per meter and an edge-clamped position for off-screen markers; for name plates, health bars, objective arrows | `scene.toScreen(pointOrEntity, { offset, margin })` | | scene.md, World to screen |
| Views | See Rendering above | `scene.view` | | scene.md |

## Game structure: systems, time, state, levels

| Capability | What, when | Entry point | Details |
|---|---|---|---|
| ECS and systems | Components as plain objects, per-frame or fixed-tick systems in groups | `scene.world`, `scene.system` | gameplay.md |
| Time | Scale, pause, groups, hitstop, slow motion, fixed deterministic tick, step | `scene.time` | gameplay.md, Time and state |
| Snapshots and saves | World, physics, animation, clock and registered state in one call; JSON saves; rewind, replay, rollback | `scene.snapshot`, `restore`, `state.serialize` | same (0.6-1.3 ms snapshot, sandbox) |
| Levels | Background preload with progress, setup, unload that frees everything the level made | `scene.load`, `level`, `switchLevel`, `unload` | gameplay.md, Levels |
| Interface | Plain DOM over the canvas; no engine widgets | DOM, `scene.debugHud(false)` | gameplay.md |

Not yet: networking.

## Build

| Capability | What, when | Entry point | Details |
|---|---|---|---|
| Game build | What players receive: bundled, minified code without dev tools, content baked when cheaper to ship than to build, static site, report | `motor build --game <g>`, `serve --site` | build.md |
| Load measurement | First and repeat visits of dev and build, local and at 10 Mbit/s | `build --compare` | build.md |
| Runtime content | Content that must build on the player's machine | `export const runtime = true`, `fn.runtime` | build.md, What the game controls |
| Loading page and events | `ship.html`, `motor:progress`, `shown`, `loaded`, `error` | | same |

## Tools for agents

Every command is `node cli/motor.mjs <command>` and works headless (tools.md has every flag).

| Tool | What, when | Details |
|---|---|---|
| `shot` | A picture of the game with performance and light numbers; `--sweep` contact sheet of cameras x hours x qualities; `--labels` names objects; `--frames` filmstrip; `--paused` deterministic; `--debug <view>`; `--pathtrace N` | tools.md |
| `view` | Contact sheet of one asset or several side by side; `--pieces`: every piece a scene placed, side by side at the same scale and light; named views (also orthographic), lens, figure for scale, lightings, `--lod all`, `--zoom`, `--inspect`, `--turntable`, `--reference` overlay and outline compare, `--silhouette` | tools.md |
| `measure` | A reference image's silhouette measured at a known height, rows of widths in meters, and a check image | tools.md; modeling.md |
| `anim` | Animation review of a character or clip: side, front and top orthographic views as frame sheets with onion skin, joint arcs, foot contacts on a timeline with slide in cm, joint speed spikes (pops), 30 vs 144 fps consistency; follows a travelling body | animation.md, Reviewing motion |
| `animcheck` | Automatic animation verifier: drives the character through each action of `games/<g>/animcheck.js` in a test stage and the real map and fails on feet sinking, floating or skating, body, tool and world interpenetration, tool grip and facing at impact, joint limits and flips, pops at transitions, posture (spine, seat, facing), culling and camera visibility, frame-rate stability (12, 30, 60, 144) and pose difference against a reference matched by phase; JSON, worst-frame sheet and reference sheet | animation.md, Verifying motion |
| `record` | Video at a fixed step with a flicker map and a stability number: flicker, shimmer, popping, crawling noise one still cannot show; `--frozen` isolates renderer noise; `--analyze` a live recording | tools.md, Recording motion |
| C key (live) | Records the canvas as the person sees it, saved by `motor serve` in `out/rec/live-*` | tools.md, Recording motion |
| `diff` | Where two pictures differ, with numbers | tools.md |
| `inspect` | Mesh report in Node in a second or two | tools.md |
| `texture` | One recipe as a sheet with channel numbers, seam and repetition | tools.md |
| `audit` | Floating, sunk, interpenetrating, missing colliders, wrong sizes, low headroom, implausible materials, shared materials, broken geometry | tools.md, Audit |
| `audio` | Render a recipe or mix to WAV, sheet and numbers (LUFS, peaks, spectrum, loop seam) | tools.md, Judging sound |
| `stats`, `profile` | fps and counts; cost of each feature, savings, top materials, budget check | tools.md |
| `profile --path` | A camera path flown in real time: frame, CPU and GPU p50/p95/p99, every hitch with time, place and cause (pipeline compile, texture build, streaming, upload, GC, cpu), per segment and per lap | tools.md |
| `baseline` | Fixed scenes and paths, RT off and on, compared with an older baseline | tools.md, Performance baseline |
| `bench=1` | Benchmark any browser by URL | tools.md, Benchmark |
| `session` | One warm Chrome kept open for fast commands; `session telemetry` from a person playing with `telemetry=1` | tools.md, Live session |
| `api` | Settings of an engine call (environment, rendering, material, light, decal, grass, outline, gpuAnimation...) with type, range, default and meaning, from the engine's option schemas, in Node | tools.md |
| `eval` and `window.engine` | The debug API: `info`, `rendering`, `memory`, `pickPixel`, `lightStats`, `simulate`, `physics`, `audio`, `exposure`, `rayTracing`, `pathTrace` and more | tools.md, Debug API |
| Debug views | `?debug=` normals, uv, wire, lod, cascades, lights, ao, albedo, roughness, mip, texel, tiling, layers, sunshadow, gi, giprobes, pathtrace, rt views | tools.md, Debug views |
| Live keys | F fly, H stats, 1-5 quality, V view modes, Z inspection zoom (viewer), R ray tracing, C record, [ ] time, M mute; games can remap or disable them | scene.md; tools.md |
| `doctor`, `--browser safari` | Check WebGPU; run page commands in Safari | tools.md |
| `build` | See Build | build.md |
| `task new` | A task folder for a game | tools.md |

## Gaps found while writing this page

- Not measured or not documented: cost of auto exposure, of the atmosphere and sky passes.
