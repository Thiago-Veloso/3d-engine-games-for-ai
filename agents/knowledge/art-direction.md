# Art direction: what makes a 3D scene look good

For the Director, the art director and everyone who makes something visible. The quality value itself (style fidelity, details, no sameness) lives in `agents/protocol.md`, Quality; this file is the visual craft that serves it.

## How to see

Look at your work the way a demanding art director at a great studio would: up close and from afar, in its real place, in its real light, and ask whether it belongs in a game people would admire. A cartoon image reads through clear shapes, joyful color and personality; a realistic one through real scale, surfaces with history, light that behaves and the small imperfections of real things. Train your eye to notice what breaks the spell: a foot that does not sink into soft ground, an object that does not truly rest on the floor, an edge that catches no light, the same surface on two different things.

## Composition
- One focal point per view. Everything else supports it. If you cannot name it, the view has none.
- Three depth layers: foreground (frames the view, often darker), middle ground (the subject), background (sky, mountains, silhouettes that fade in the haze).
- Leading lines toward the focal point: shores, roads, fences, rivers, rows of trees.
- Rule of thirds for horizons and landmarks. A horizon in the exact middle feels static.
- Negative space is a tool: a clearing makes a forest readable.

## Light and color
- Light direction is the main decision. Side and back light reveal form and texture; noon light from above flattens everything.
- Golden hour and overcast forgive almost everything; harsh noon exposes every weakness.
- Warm light, cool shadows (or the opposite) give depth. Keep shadow detail: crushed blacks look cheap.
- Limited palette: a dominant hue, a secondary, and an accent used sparingly (a red door, a lantern).
- Atmospheric perspective: far things lighter, bluer and lower contrast. Fog is depth, not just weather.
- Value structure first: squint at the image (or view it tiny). If it reads in grey values, color will only help.

## Scale and proportion
- Everything must agree with a 1.8 m person: doors 2 to 2.2 m, steps 15 to 20 cm, tables 75 cm, chairs 45 cm seat, railings 1 m.
- Wrong scale is the most common reason a scene looks like a toy.
- Texture scale is scale too: planks 15 to 25 cm, bricks 21 x 6.5 cm, grass blades a few mm wide.

## Detail and believability
- Detail where the eye goes (near the path, at the focal point, at eye level); simplicity elsewhere.
- Nothing in nature is uniform: vary scale, rotation, color, density. Clusters and gaps.
- Wear tells stories: worn edges, dirt at the base of walls, moss on the north side, a path worn in the grass.
- Edges catch light: bevel them. Sharp CG edges read as fake.
- Ground contact: objects must sit in the ground (slightly sunk, grass around them, darker at the base), never float.

## Surfaces and realism
- Surfaces carry most of a model's quality: a simple shape with a true surface passes, a fine shape with a fake one never does. Give texture work the most care and time, and judge it first (`texturing.md`).
- Study before making: every surface and plant the game wants believed starts from real references (photos, scans, how the material forms and ages, the size of its features in cm). A surface invented from memory reads as procedural.
- Realism means no primitive shapes: nothing may read as a box, sphere, cylinder or noisy icosphere. Rocks fracture, logs are irregular, crowns are branch structures with sky between.
- The tells of a fake surface: uniform scattered dots, wrong scale, one frequency, embossed normals, flat roughness, visible tiling, smeared transitions. Name them when you review.
