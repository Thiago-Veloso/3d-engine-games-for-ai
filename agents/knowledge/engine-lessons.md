# Engine lessons

Things learned while making games with this engine that help any game. Newest first. One line each, with the reason.

- Bevelled boxes (`radius > 0`) cost about 108 triangles each, plain boxes 12: use plain boxes for floor boards, rafters and skirting.
- In zsh an unquoted `$args` is not split, so CLI flags like `--cam`/`--look` passed that way are silently ignored and every shot is the start view: pass flags directly.
- When several sessions share the repo, commit with explicit paths (git add <paths>) and check `git diff --cached --name-only` first: files staged by another session get swept into your commit otherwise.
- Player ground detection must use the whole player footprint, not its center; otherwise steps narrower than the player (0.30 m tread vs 0.35 m radius) block the climb (the built-in player does this; custom controllers should too).
- Wooden boards from boxes: give each piece UVs along its longest axis pointing at one plank of the game's planks texture recipe, so every box reads as a single board with its own tone; no extra recipe needed.
- Never scale trees, rocks or props by `scene.density`: the layout changed with the quality level and a tree appeared inside the camera at ultra. Only grass-like decoration may scale.
- Very low sun (time after about 17.5 with default maxElevation) puts hilly foregrounds fully in shadow; check the player start view at the chosen time.
- Foliage keeps its normals on both sides (translucent materials do not flip back faces); otherwise back-facing leaves and grass render black.
- Grass: clumps of about 22 thin blades (width 0.018), spacing 0.6 m, `maxDistance` 45, no shadow casting: about 25 k clumps stays under 12 ms GPU at medium on an M1.
- Sun versus sky balance: sun illuminance about 4 to 6 times the sky irradiance looks natural; exposure about 1.2 by default.
- Water looks best with a terrain heightmap: depth-based transparency shows the bed near the shore.

## From the Mina restart (2026-11-26)
- Stylized characters: never decimate SDF sculpts with QEM (random triangles). Measure the reference (`motor measure`), trace it (`motor view --reference --silhouette`, ortho), build with `kit.loft` + `mesh.mirror`, then `kit.facet` (planar facets) and `paintFaces`/`jitterColors`; skin with `kit.skinWeights`. Never stack fixes on a broken base: rebuild.
- Low-poly ground: per-square color mosaics read as checkerboards and stair steps; an irregular triangulation with colors sampled from smooth fields reads right.
- From a high fixed camera, GI volumes above the ground light nothing: turn GI off there (8 ms saved), keep it for interiors and low cameras.
- Small ground cover must not cast sun shadows; many tiny leaves cost more than fewer big ones (and look better).
- Headless GPU timing is unreliable when another page (the person's browser, another agent) uses the GPU; compare with care, one GPU job at a time.
- A broken particle shader blacks out the whole frame (WGSL error); validate custom particle code.
- Skipping sun cascade updates (`shadowInterval`) makes moving shadows flicker; changing `shadowSize` at runtime without reallocation misaligns shadows.
- A skinned character followed by a high camera sits in a far sun cascade (15 m away is cascade 2 at high), which `shadowInterval` redrew only every 2nd or 3rd frame: its shadow and self-shadowing stepped and flickered at medium and above. Cascades whose depth slice holds a skinned character now redraw every frame (`passes.js` plan). Also keep auto LOD off on a hero character (`lod: false` on its material): the coarser levels drop small face parts like eyes, which pops.
- Procedural springs written as one explicit Euler step per frame blow up at low frame rates (a 20 rad/s pelvis spring at 12 fps sent the mina player's hips kilometres down, so it vanished at medium quality on a large window and not at low): substep every spring (about 1/240 s) or use an exact damped spring, and test motion at 12 and 6 fps (`motor record --fps 12`).
