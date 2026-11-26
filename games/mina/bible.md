# Mina: bible

Every agent follows this file. Each section names its owner, who keeps it true; others propose changes through the Director. Building blocks is shared: each author appends its own lines.

## Vision (owner: Director, with the person)
One sentence: what the player experiences. The one image that represents the game.

## Pillars (owner: Director, with the person)
Two or three words every decision is checked against.

## Platform (owner: Director, with the person)
In-game language(s). Target browsers and devices. Inputs (keyboard and mouse, gamepad, touch) and what each must allow. Accessibility the game commits to.

## Game design (owner: game design director)
Genre and format, core loop, player and camera, controls, rules, progression, interface flow. Tuning: the intent of each value here, the values themselves in code (point to the file).

## Narrative (owner: narrative director, or the Director when the game has none)
Premise, world, characters, tone and voice. How much story the game wants, possibly very little.

## Art direction (owner: art director)
Style (cartoon, stylized, realistic), palette (dominant, secondary, accent), level of detail, time of day and mood, the look of the interface, references.

## Audio direction (owner: audio)
Sonic identity, ambience, music, feedback sounds, mix priorities, where silence is used.

## Level design (owner: level design director)
Shape and scale of the world, main paths, landmarks, the player's start, rhythm of spaces.

## Building blocks (every author appends its own)
One line per reusable module: path, what it does, its params. Later work reuses the code while keeping the look varied.

- `assets/pine.js`: low poly pine of overlapping tiers of thin bent plates, vertex colored (deep teal roots to lighter tips), dark trunk barely showing, cylinder collider at 70% of the bottom tier radius. Params: `seed`, `height` (m, default 6.5), `width` (crown width multiplier, 1), `jitter` (0 calm to 1 ragged), `tiers` (default from height).
- `shapes/stone.js`: shared stone toolkit: `cutBlock` (box cut by random planes with soft blends), `paintStone` (gray-green vertex color with gentle noise and darker base), `mossCover` (spaced square leaf cards in patches on top faces, spilling over edges), `scatterOnSurface`, stone and leaf materials.
- `assets/boulder.js`: angular boulder with moss. Params: `seed`, `size` (m, 2.4), `moss` (0 to 1). Hull collider.
- `assets/slab.js`: tilted slab half sunk, or standing stone. Params: `seed`, `length` (2.2), `standing`, `moss`. Hull collider.
- `assets/stepping-stone.js`: flat irregular 5 or 6 sided slab in the ground. Params: `seed`, `size` (0.55), `sides`. No collider.
- `assets/pebbles.js`: small faceted rubble cluster. Params: `seed`, `count`, `spread`, `size`. No collider.
- `assets/ore-rock.js`: mineable rounded chunky lump. Params: `seed`, `size` (1.0, about 0.9 m high), `ore` ('none' or 'copper': orange metallic flecks). Cylinder collider.
- `stage.js`: temporary viewing stage (grass-green plane, warm 16h sun, soft shadows, AO, TAA, fixed high three-quarter camera) with `?stage=pines` (seven pine variants), `?stage=lineup` (every rock type in a row) and by default `ROCK_COMPOSITION` (rocks, path and pines). `setupStage(scene, kit, { pines })`. Lighting is a placeholder until the lighting step.

## Budget (owner: Director)
The defaults in agents/knowledge/performance.md, in every target browser. Tighter limits here only if this game needs them.

## Out of scope (owner: Director)
What we are explicitly not doing now.
