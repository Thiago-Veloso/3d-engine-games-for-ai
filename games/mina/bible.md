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
- `shapes/stone.js`: shared stone toolkit: `cutBlock` (crisp block from planes with small chamfers), `meshStone` (flat shaded mesh), `paintStone` (gray-green vertex color with gentle noise and darker base), `mossCover` (small flat square leaves in patches on top faces with strands cascading down the sides), `scatterOnSurface`, stone and leaf materials.
- `assets/boulder.js`: angular boulder of 2 to 4 stacked or leaning chunks with moss. Params: `seed`, `size` (m, 2.4), `moss` (0 to 1), `chunks`. Hull collider.
- `assets/slab.js`: tilted slab half sunk, or standing stone. Params: `seed`, `length` (2.2), `standing`, `moss`. Hull collider.
- `assets/stepping-stone.js`: flat irregular 5 or 6 sided slab in the ground. Params: `seed`, `size` (0.55), `sides`. No collider.
- `assets/pebbles.js`: small faceted rubble cluster. Params: `seed`, `count`, `spread`, `size`. No collider.
- `assets/ore-rock.js`: mineable cluster of 2 or 3 angular lumps. Params: `seed`, `size` (1.15, about 1 m high), `crack` (0 to 3 crack stages), `chunk` (index: one Voronoi piece centered on its site, light fresh fracture faces; `oreChunks(params, kit)` gives the sites, sampled inside the rock), `ore` ('none' or 'copper': faceted orange crystals set into the faces). Hull collider.
- `assets/ore-nugget.js`: dropped ore piece, faceted lump. Params: `seed`, `kind` ('stone' or 'copper'), `size` (0.22). Bouncy hull collider.
- `play/mining.js`: mineable rock interaction. `placeMineable(scene, kit, { position, yaw, params })` places an ore rock as one solid mesh; `hitRock(scene, rock, time, from)` shakes and squashes it, throws angular shard chips (copper chips on copper) and swaps to the next crack stage (`ore-rock` `crack` 1 to 3: carved grooves that widen); the 4th hit swaps to 6 to 10 Voronoi pieces (`chunk`) that slump near the base with 2 or 3 small ones flying, a dust puff and ore nuggets (copper 2 to 4 plus 1 or 2 stone, plain 2 or 3 stone), pieces sink one after another (0.9 s each, the small fliers last); `miningSystem(scene, rocks)` runs it. Tuning in `MINING`.
- `shapes/plants.js`: shared plant toolkit: `blade` (tapered flat blade box with root to tip color), `plantMaterial(name, extra)` (vertex colors, engine wind, `BEND_SHADER` vertex hook that pushes and lowers plants away from 3 bender slots in params), `windWeights`.
- `assets/grass-clump.js`: tall blocky grass clump. Params: `seed`, `height` (0.7), `radius` (0.22), `blades`.
- `assets/ground-cover.js`: loose ivy and clover patch of flat square leaves with a share of dry fallen leaves in warm browns. Params: `seed`, `radius` (0.8), `leaf` (0.42), `density` (1.1), `dry` (0.05, fraction of fallen leaves), no sun shadow. The clearing scatters three kinds: drifts at rock bases and path edges, loose leaves in the open, root drifts with more dry leaves at pine bases.
- `assets/flowers.js`: flower cluster with base leaves. Params: `seed`, `kind` ('lavender', 'white', 'blue', 'yellow'), `spread` (0.2).
- `assets/fern.js`: broad folded leaves arching out. Params: `seed`, `size` (0.7), `fronds`.
- `assets/twig.js`: dark bare thorny twigs, standing or `lying` (dry twigs on the ground). Params: `seed`, `size` (0.9), `lying`.
- `play/foliage.js`: `foliageBend(scene, models, sources)` collects the plant materials of the given models and writes the benders each frame (sources: positions or `time => position`), with a springy trail so plants recover with a small overshoot. Tuning in `BEND`.
- `shapes/wood.js`: wood toolkit: `ringCap` (cut face with light and dark growth rings), `barkTint`, bark and ring colors.
- `assets/stump.js`: low cut pine stump with ringed top, flare and roots. Params: `seed`, `radius` (0.2), `height` (0.36). Cylinder collider.
- `assets/log.js`: short lying log with ringed ends. Params: `seed`, `radius` (0.12), `length` (0.7). Hull collider.
- `play/chopping.js`: choppable pine. `placeChoppable(scene, kit, { position, yaw, params, onLand })`; `chopTree(scene, tree, time, from)` sways it away with a damped spring, throws wood chips and drifting needle plates; the 4th hit fells it (gravity-driven rotation about the stump cut, bounce on landing, dust along the trunk, `onLand({ position, strength })` for camera shake), drops 8 to 10 logs (a pine is worth about 8 to 10 logs; a fallen log is worth a whole tree), then sinks it away leaving a stump; `fallBenders(tree)` feeds `foliageBend` so grass is pushed by the fall; `choppingSystem(scene, trees)`. Tuning in `CHOP`.
- `world/clearing.js`: ground layouts (`CLEARING`, `REPLICA`: size, quad, path function, lane range, tilt, mounds); `makeClearing(noise, layout)`: the ground is an irregular flat-shaded triangulation (jittered grid, cells near the path and yard split into four), and `facet`, `lowest` and `along(x, z, yaw, length)` (height and tilt for long objects) sample the drawn triangles, so placed things sit on the ground they are drawn on. The clearing's relief and path: `CLEARING` (size, quad, path width, mounds), `pathX(z)`, `pathDistance(x, z)`, `makeClearing(noise)` returning `height`, `normal`, `dirt` (0..1 path mask), `lane` (0..1 open lane about 3.5 m wide with a soft margin), `facet(x, z)` (height and normal of the drawn facet), `lowest(x, z, r)` (lowest drawn ground under a footprint, for placing rocks and trees so nothing floats).
- `assets/clearing-ground.js`: the clearing ground as flat-shaded 0.8 m facets, each painted (rich green base, darker hollows, slopes and under trees, lighter sunny tops, warm bare earth on steep mound sides, a light calm lane with a brown-olive dirt core), mesh collider. Params: `shade` (list of `[x, z, radius]` to darken under trees).
- `assets/fallen-log.js`: big lying mossy log, warm orange bark, ringed ends, branch stubs. Params: `seed`, `length` (4), `radius` (0.34), `moss`. `fallenLogPieces(params, rng)` gives its break segments.
- `play/fallen-logs.js`: choppable fallen log. `placeFallenLog`, `hitFallenLog` (roll wobble, wood chips, moss bits); the 2nd hit splits it into 3 or 4 warm log pieces that pop apart with physics and dust, and stay as the tree's worth of wood; `fallenLogSystem`. Tuning in `LOG_CHOP`.
- `stages/replica.js`: `?stage=replica`, the composition of `refs/00-main-forest.jpg` rebuilt with our assets on the `REPLICA` layout.
- `world/clearing.js` `MAP`: the playable clearing layout (path from the forest edge into the miners' yard, `mine`, `yard` round packed-dirt yard, `cabin` footprint beside the mine on the mine's right looking out, `flats`, `yards`, mounds ringing the clearing).
- `stages/map.js`: the default stage (`?stage=map` without the walking player): the clearing built from `MAP`, closed by a continuous ring of rock walls (`cliff` with `opening: false`) along `MAP.ring` with one exit gap where the path leaves, blocked just outside by a fallen boulder and slabs; decorative pines only outside the ring; inside, every tree is choppable; rim rocks and slabs, stepping stones, cliff with the mine, cabin placeholder, yard dressing (fire pit, seats, woodstore, lantern posts), mineable rocks, fallen logs and choppable pines (`MAP_PIECES`).
- `assets/cliff.js`: rock cliff with a stone doorway (or a plain rock wall segment with `opening: false`, one box collider) (lintel and jambs) and a dark mine opening; colliders leave the door blocked by a named `mine door` box. Params: `seed`, `width`, `height`, `depth`, `opening`.
- `assets/lantern-post.js`: wooden path marker post with an arm and a hanging glowing lantern (emissive, no light). Params: `seed`, `height`.
- `assets/fire-pit.js`: stone ring with ash and charred sticks. Params: `seed`, `radius`.
- `assets/woodstore.js`: wood storage rack under a lean-to roof; `stored` (0 to `WOODSTORE_CAPACITY`, 40) fills it log by log in stacked rows; `slots()` gives the stack order.
- `assets/cabin-footprint.js`: translucent placeholder block of the cabin with its door marked on the +x side wall.
- `stage.js`: temporary viewing stage (grass-green plane, warm 16h sun, soft shadows, AO, TAA, fixed high three-quarter camera) with `?stage=pines` (seven pine variants), `?stage=lineup` (every rock type in a row), `?stage=mine` (two mineable rocks hit automatically every 0.4 s until they break), `?stage=plants` (every plant in a row), `?stage=grass` (a probe walking through tall grass), `?stage=chop` (a pine chopped every 0.55 s until it falls) `?stage=composition` the earlier clearing: relief ground, `ROCK_COMPOSITION` (rocks, stepping stones along `pathX`, pines) placed on it and dressed with instanced grass bands, ivy (tilted to the slope), flowers, ferns and twigs. `setupStage(scene, kit, { pines })`. Lighting is a placeholder until the lighting step.
- `lighting/daylight.js`: the clearing's afternoon light. `lightClearing(scene)` sets the environment (`AFTERNOON`: low warm sun from back left, teal fog, grading), rendering (TAA, strong AO, soft shadows), a ground-hugging volumetric medium for sun shafts (`AIR`) and one post effect `mina look` (tilt-shift edge blur and teal shadow / warm highlight split toning, params `GRADE`: v0 shadow multiplier and lift, v1 highlight multiplier, v2 blur start, end, radius in px, shadow luma ceiling); returns `{ air, look }` for live changes (day and night later).

- `assets/miner.js`: the main character after `design/mina/refs/character-main.png`: a skinned low poly miner sculpted from signed distance forms (smooth unions, tapered round cones) meshed and decimated into large flat facets, one solid tone per facet (1.68 m, about 6k triangles, vertex colors only; helper `form(kit, shape, triangles, voxel)`), chunky messy dark hair, short beard, large dark oval eyes with one highlight and a small smile, red vest open over a cream shirt with rolled sleeves, big orange scarf, green trousers, tall cuffed boots, bare big fists, a crossbody strap from the right shoulder to a satchel on the left hip and an empty tool holster on the back strap. Params `{ seed, helmet: 'off' | level (default 'off'; on, the hair tufts are dropped so nothing pokes through), bag: 0..3 (0 no satchel, larger grows it), lamp }`; colors in `MINER_PALETTE`. Joints: `root`, `hips`, `spine`, `chest`, `neck`, `head`, `shoulder|upperarm|forearm|hand|fingers|thumb.L/.R`, `thigh|shin|foot|toe.L/.R` (L is the character's left, +X; front +Z; slight A-pose, every rest rotation identity). Attachment joints (no skin, `anim.attach(entity, joint)`): `tool.R` (right fist), `hold.L` (left fist), `back` (the holster on the back), `helmet`, `belt` (right hip). Parts: body, and with a helmet also helmet and lamp lens; showing or hiding the helmet in play means swapping the asset with the other `helmet` value (`scene.setAsset`).
- `stages/character.js`: character viewer, opened from `game.js` by `?hero=sheet` (the miner turned 0, 45, 90, 180 degrees, plus two with the helmet), `?hero=pose` (four test poses held by a pose hook), and `?hero=clearing` (the miner on the path at `CHARACTER_SPOT`). `GAME_CAMERA` is the decided gameplay camera for the clearing: position [0, 11, 13.1], target [0, 0.9, 1.4], fov 40 (the character about 120 px tall in a 900 px high frame); the gameplay step should follow the player with this offset (position minus target).
- `assets/hero.js`: the main character rebuilt from scratch after `design/mina/refs/character-main.png` (same proportions: 1.72 m, head about a quarter of the height): each part sculpted as its own signed distance shape (head, arms, hair, beard, brows, mouth, scarf, shirt, vest, sleeves, rolled cuffs, hem, trousers, boots, soles, strap, satchel), welded, decimated to a per-part triangle budget and flat-faceted with one tone per facet and gentle variation (helper `sculpt`); about 4.5k triangles, vertex colors only, colors in `HERO_PALETTE`; separate eye discs with one highlight. Params `{ seed, helmet: false | 1..3 (leather, yellow, iron; the hair is trimmed under it), look: 'dressed' | 'grey' (bare anatomy) }`. Skeleton `HERO_JOINTS`: `root`, `hips`, `spine`, `chest`, `neck`, `head`, `shoulder|upperarm|forearm|hand|thigh|shin|foot|toe.L/.R` (L is +X, front +Z, every rest rotation identity), attachment joints `tool.R`, `hold.L`, `back`, `helmet`, `belt`; each part is skinned only to the joints it belongs to (sleeves to the upper arm, vest sides to the chest), so raised arms deform cleanly. Parts: body, and with a helmet also helmet (rigid on `helmet`).
- `stages/hero.js`: viewer for `assets/hero.js`, opened from `game.js` by `?hero=sheet` (grey anatomy beside the dressed hero), `?hero=helmet` (no helmet and the three levels), `?hero=pose` (swing, arms raised, stride, carry held by `holdHeroPose`, poses in `HERO_POSES`) and `?hero=clearing` (on the path at `HERO_SPOT` from `HERO_GAME_CAMERA`). The previous miner viewer moved to `?miner=`.

## Budget (owner: Director)
The defaults in agents/knowledge/performance.md, in every target browser. Tighter limits here only if this game needs them.

## Out of scope (owner: Director)
What we are explicitly not doing now.
