# Texturing: surfaces that are believed

For everyone who makes or judges a surface: the asset artist above all, the technical artist, the lighting artist and the art director. A model is believed mostly through its surface: a simple shape with a true surface passes, a fine shape with a fake surface never does. `art-direction.md` is the eye; this file is the craft of the surface itself, in any style. The tools are in `docs/assets.md` (GPU texture recipes, layered materials) and `docs/tools.md` (`motor texture`, debug views).

## Study the real thing first

You cannot make what you have not looked at. Before writing a recipe for anything the game wants to be believed (and for a stylized game, before deciding what to keep and what to simplify), find out what the material really is: search for photographs and scans, botany, geology or carpentry notes, breakdowns by artists who made it well. Write down, in the game's `memory/notes.md` under the recipe's name, what it is made of, the size of each feature in centimeters, how the sizes are distributed, how it ages, and where things collect. Ten minutes of study saves three rounds of redo, and a surface made from a vague memory looks like every other procedural texture. When the brief names a reference, match it side by side; when it does not, find one.

## What makes a surface read as fake

Learn these by name, because the eye finds them in a second:
- **Uniform scatter**: dots, pebbles or sticks of one size, evenly strewn, each sitting on top of the surface. Real features follow power laws (many small, few large), cluster, overlap, half-bury themselves and gather where gravity, water and feet put them.
- **Wrong scale**: features too big or too small for the world. Every feature has a size in centimeters; check it against the tile size in meters.
- **One frequency**: a single noise or cell pattern. Real surfaces have macro variation (meters), meso structure (centimeters) and micro grain (millimeters), each doing a different job.
- **Same-size cells**: Worley cells read as lizard scales or flagstones unless warped, varied in size and broken.
- **Detail living only in the normal map**: an embossed, plastic look. Height, albedo and roughness must agree.
- **Uniform roughness**: real roughness changes with wetness, wear, dust and material more than color does.
- **Flat or saturated albedo**: real materials sit in narrow albedo ranges (soil and bark about 0.1 to 0.25 linear, grass 0.08 to 0.2, stone 0.2 to 0.4, dry sand up to 0.45, fresh snow 0.8); variation comes from hue shifts as much as brightness. Nothing reaches pure black or white.
- **Visible tiling** and **no macro variation**: the same patch every few meters, the same tone across a whole field.
- **Linear smears between materials**: grass fading into dirt like a cross-dissolve. Real transitions are decided by height and process: sand fills the gaps between pebbles first, grass thins at a path's edge in tufts, moss starts in cracks.
- **Detail everywhere at the same strength**: real surfaces have quiet areas and busy ones.

## How good surfaces are built

- **Height first.** Build the height field the way the material formed (soil, then the stones pressed into it, then the litter on top), then derive albedo, roughness and AO from height and from the masks of each element. A surface whose channels come from one structure reads as one thing.
- **Elements, not noise.** Model the things the surface is made of (a pebble, a needle, a plank, a shake), each with its own shape, size distribution, orientation and tone, placed by rules (no overlap or deliberate overlap, gathered in low places, aligned with flow or grain). Noise shapes and varies them; noise alone is not a material.
- **History as layers.** Weathering is a process with a direction: rain washes from the top, damp rises from the ground, dust settles in cavities and on what faces up, wear takes edges and the places hands and feet touch. Put each as a layer with a mask that follows its cause (`docs/assets.md`, Layered materials), blended by height, so one recipe serves many objects that each have their own past.
- **Macro variation beyond the tile.** The world-space variation that never repeats (patches of drier grass, a damp hollow, a sun-bleached wall) belongs to layer masks, terrain variation and the scene, not inside the tiling recipe. Without it, any tile reads as wallpaper.
- **Roughness tells the story.** Wet is smooth, worn is smoother or rougher by material, dust is rough, oil and hands polish. Spend as much thought on it as on color.
- **Restraint in normals.** Strong normals make everything look embossed. Let real geometry carry the large forms and the normal carry what geometry cannot.
- **Geometry and texture share the work.** Realism means no primitive shapes: a believable silhouette comes from modeling (fracture planes, irregular logs, real branch structures), and the texture is not asked to fake a form it cannot. A surface that is right on a wrong shape still looks wrong.

## Scale and density

Texel density is part of scale: near a first-person camera the ground and anything within reach want about 1024 px per meter, and never under 512; hero props the same; far things 256. Density must match between neighbours, or one object looks blurred against another. A texture set has a fixed size (1024 at medium and high, 2048 at ultra, a material may ask for twice its quality's size: `textureSize: 2048`), so the tile size in meters decides the density: a 2 m tile at 1024 px is 512 px/m. Smaller tiles raise density and make repetition visible; break it with variation at larger scales and a detail map at a finer scale. Check with `--debug texel`, `mip` and `tiling`.

## Living things

Vegetation is structure before texture. A tree is a hierarchy (trunk, scaffold branches, branches, twigs, leaves grouped at twig ends) with sky between the clusters and a dark empty interior; a crown made of evenly spaced cards around a center is a lollipop whatever its leaf texture. Foliage cards show twigs carrying leaves at their real size, vary in hue per cluster, let light through when backlit and have a soft sheen. Grass is many thin blades of several kinds growing in clumps that lean together, over a ground that is itself grassy (thatch, not a smooth green), dense near the eye and thinning with distance. Bark is species-true and follows the world's scale along the trunk, never stretched with the branch. The engine's tools for this (docs/rendering.md): `scene.grass` (blades generated on the GPU in clumps, the game's kinds, colors and density hooks, wind, bending, a far tint so the field never ends in a line), thin-sheet shading (`translucency` 0.6 to 0.9 and a warm `translucencyColor` for leaves and blades: they glow against the sun, never white; `specular` for waxy leaves), `scene.impostor` for far trees, and `scene.decal` for what lies on a surface without being part of its tiling texture (puddles, litter at path edges, footprints, stains): a decal recipe is one image with alpha zero at its borders, real size in the box.

## The engine's surface tools (docs/assets.md, Surface features)

- **Anti-tiling** (`antiTiling` on a material or layer): hex tiling hides the repeat of any planar texture at no loss of contrast. Use it on every large ground or wall surface seen over many tiles; keep `rotation: 0` (or small) for textures with a direction (planks, ripples, siding, bark along a trunk). It does not replace macro variation: still vary tone and wear over meters.
- **Detail maps** (`detail`): the third frequency. A small tile (10 to 30 cm) of grain, grit, fibres or pores, authored around mid gray, adds the millimetres a 1024 set cannot hold within reach, and fades away by `distance`. Give each material its own kind of detail (wood fibre is not stone grit).
- **Parallax** (`parallax`): real depth from the height channel for surfaces with relief that the eye reads at an angle (cobbles, bricks, bark plates, shingles, gravel, ploughed soil). The height must be true (stones high, mortar low): parallax shows a wrong height at once. Keep `depth` real (2 to 6 cm for cobbles) and the effect near (`distance`); its self-shadow is what sells it under a low sun.
- **Baking** (`kit.bake`, docs/modeling.md): model the relief (cracks, fracture faces, carved detail, knots) in a dense mesh or a signed distance shape, keep the drawn mesh light, and bake the dense one into its normal and occlusion. The tiling recipe still gives the material; the bake gives the form.
- **Terrain per pixel** (docs/scene.md, Terrain): ground is a layered material over the terrain, every transition decided by height and cause (masks), never by a vertex-color fade. Paint large decisions (paths, forest floor, shore) as a terrain-wide mask (`t.mask`) and break their edges with noise and `heightBlend`.
- **Resolution and memory**: ask `textureSize: 2048` for surfaces within reach in a realistic game; when the scene holds many large sets, the Director can turn on block compression (a quarter of the memory, a faint loss up close). `memory().textureMB` shows the cost.

## Judge it honestly

Look at every surface in three ways before reporting: alone (`motor texture`: every channel, the 3x3 tiling and the numbers; a high `repetition` or a `seam` above 3 is a pattern the eye will find; `--lit` under light), in place at 1 m, 5 m and 30 m in the scene's light, and side by side with the reference photograph. Ask what a photographer standing there would see that you do not. When the engine cannot reach the target (a missing sampling technique, a resolution limit, a blending rule), make the best the tools allow, say so in the report and describe the general capability that would close the gap.
