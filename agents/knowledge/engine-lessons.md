# Engine lessons

Things learned while making games with this engine that help any game. Newest first. One line each, with the reason.

- Wooden boards from boxes: give each piece UVs along its longest axis pointing at one plank of the `planks` texture, so every box reads as a single board with its own tone; no new recipe needed.
- Never scale trees, rocks or props by `scene.density`: the layout changed with the quality level and a tree appeared inside the camera at ultra. Only grass-like decoration may scale.
- Very low sun (time after about 17.5 with default maxElevation) puts hilly foregrounds fully in shadow; check the player start view at the chosen time.
- Foliage keeps its normals on both sides (translucent materials do not flip back faces); otherwise back-facing leaves and grass render black.
- Conifer foliage reads well with the `needles` recipe on large cards (leafSize 1.4) and `droop` 0.5; thin needle strokes vanish at distance.
- Grass: clumps of about 22 thin blades (width 0.018), spacing 0.6 m, `maxDistance` 45, no shadow casting: about 25 k clumps stays under 12 ms GPU at medium on an M1.
- Sun versus sky balance: sun illuminance about 4 to 6 times the sky irradiance looks natural; exposure about 1.2 by default.
- Water looks best with a terrain heightmap: depth-based transparency shows the lakebed (sand ripples) near the shore.
