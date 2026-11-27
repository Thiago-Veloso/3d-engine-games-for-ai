# Mina: Game Design Document

Status: the proof of concept is finished and its code was removed. This document is everything the POC taught us, written to restart production from zero with a higher quality bar. It is engine-agnostic.

Reference images live in `design/mina/refs/`. **`00-main-forest.jpg` is the primary art reference**: trees, grass, ground cover, flowers, rocks, ground and light should match it as closely as possible.

---

## 1. Pitch

A small, polished mining game with a family story. You live in a forest clearing at the foot of a mountain. Every swing gives something back. Upgrades open the next goal. Each trip goes deeper into the mine, and each floor tells you a bit more about why your father never came home.

**Target feeling:** cozy and tactile on the surface, tense and mysterious underground, emotional at the end.

## 2. Pillars

1. **Constant, juicy interaction.** Every action gives immediate feedback (hit, particles, sound, number, reward). Short reward loops for a player used to fast stimulus.
2. **Goals at three horizons.** Short: fill the bag. Medium: the next upgrade. Long: go deeper and find the father.
3. **Small and polished.** A small world where every model, animation and sound is made with care. Better fewer things done beautifully than many things done roughly.
4. **The game is a mirror.** The player keeps going deeper and gathering more, exactly like the father and grandfather did. The ending makes them notice it.

## 3. Story

### Setup (intro cutscene)
- "My father went down this mine every day for thirty years."
- "One winter night, he didn't come back."
- "At the door he left his helmet and a note:"
- *"The heart of the mountain is down at the bottom. Come find me."*

The note sits on the nightstand by the bed, next to a photo of the father, and can be read again at any time.

### What the player discovers underground
Pages of the father's diary are found on the way down (one every two floors):
- **Floor 2:** "Day 1. My father died coughing, talking about a heart deep in the mine. My wife says it's nonsense. I need to know what he saw."
- **Floor 4:** "Day 40. I go down every day and come back later and later. My son doesn't even wait up anymore. I say it's for the money. It isn't. It's for my father."
- **Floor 6:** "Day 112. I found his pickaxe stuck in the wall, right here. He got far. Why did he never tell us?" The **grandfather's pickaxe** lies next to the page. It is a usable tool, stronger than the early ones.
- **Floor 8:** "Day 150. I found it. It glows as if it were alive. I stared at it for hours. On the way back my head spun and my nose bled. Like father, at the end."
- **Floor 10:** "Day 153. Now I understand. The stone sickens whoever stays near it. If I take it home, I take death to my son. I'll stay down here with it. It's the only way nobody else comes down."

### The twist (last floor)
At the bottom lies the **heart of the mountain**: a beautiful glowing stone, the father's helmet beside it, and a final letter:
> "Son. If you got this far, you're as stubborn as me and your grandfather. I didn't abandon you. I stayed so the mountain wouldn't take you too. Now the choice is yours."

Standing near the stone drains health (radiation-like sickness). The player chooses:
- **Take the stone.** Rich, but health keeps draining all the way home (never below a minimum). Ending: you wake with your father's tiredness, write a note and leave it at the door with your helmet: *"The heart of the mountain is down at the bottom. Come find me."* The cycle continues.
- **Seal it with dynamite.** You climb back weak and empty-handed and reach home at sunrise. "For the first time I understood my father. The treasure was never the stone."

Endings are short cutscenes (text over images or staged camera shots).

## 4. World

### Surface: the clearing (home)
- A forest clearing in daylight at the foot of a cliff, styled like `00-main-forest.jpg`.
- The **mine entrance** is in the cliff. A dirt path with stepping stones leads to it.
- **The miners' yard** (the home and the mine are one place): in front of the mine mouth lies a round yard of bare packed dirt, about 8 to 10 m across, where the family has always lived, with a fire pit for cooking, log and stump seats, lantern posts and the wood storage rack under a small lean-to, where chopped wood is dropped and shows as stacked logs that grow with the stock. The cabin stands against the cliff right beside the mine: standing in the mine mouth looking out, it is on the right, and its door is on its side wall facing the mine entrance. Grass starts a little beyond the yard with a soft transition, and the path from the clearing leads into the yard.
- **Natural boundaries and paths** (as in `00-main-forest.jpg`): soft grassy mounds and hills with ivy spilling over their edges frame the walkable path; dense pines and rock slabs close the rest. The path reads by itself between the mounds, with stepping stones, and the player simply cannot climb the mounds. No invisible walls in open ground.
- **Path markers**: small wooden posts with a hanging lantern (like the brown post in the reference) along paths and at junctions.
- **Set dressing from the reference**: a fallen, moss-covered log across the grass, flower clusters around rocks and trees, rocks half covered by ivy.
- **Surface rocks** can be mined for basic stone and copper. Better ores exist only underground.
- **Enclosure**: the clearing is ringed by rock cliffs and big boulders (not trees, since trees can be chopped). The exit is a path between rocks that visibly leads away but is blocked a little inside. Beyond the rocks the forest is decorative.
- **Camera**: locked top-down 2.5D view (fixed angle, follows the player).
- **Trees** inside the clearing are all choppable and for wood and regrow after a couple of mine trips.
- **Tree growth cycle**: big pines take more hits to fell and drop much wood (about 8-10 logs at full size). After a felled tree, the stump stays a few minutes and disappears when the player is not nearby; a sapling then sprouts in the same spot and grows through visible stages over time. The bigger the tree when cut, the more hits it takes and the more wood it gives.
- **Woodpile storage**: a log rack in the yard where the player drops chopped wood; it shows the stored amount as individual logs stacking up (the rack does not grow, the logs inside do).
- **Fallen logs**: a few big mossy logs lying in the clearing (as in the reference). They are rare but efficient: two axe hits break one and it gives as much wood as a whole tree.
- **Ground look**: flat areas are grass; slopes turn into strong warm brown earth with a soft transition; the surface reads as small squares of close shades of brown and green changing gradually (as in the reference), with dry twigs scattered around.
- **The cabin is in the same map**, large enough to walk into. The roof and front wall hide while the player is inside (cut-away view).

### Cabin progression (the spine of the meta game)
Visual stages (2026-11-26): 0 ruined; 1 repaired; 2 + lean-to roof on the left side (facing the camera); 3 an L-shaped cabin whose inner corner is filled by the lean-to roof, closing a square footprint; 4 the most beautiful: loft with gable window, covered porch with bench, flowers, lanterns, stone path, herb bed, weather vane. Each stage must read as clearly different from the game camera.

The game starts with a **damaged cabin**: broken walls and a collapsed roof. The player sleeps in a tent next to it.
1. **Repair**: unlocks entering the cabin, the bed (character upgrades) and the chest (storage).
2. **Expand**: unlocks the workbench under a lean-to roof outside (bag, belt, cart, dynamite).
3. **Workshop**: unlocks the anvil under the lean-to (pickaxe, helmet, lantern).
4. **Complete home**: more max health, decoration, a lived-in look.

Each stage visibly changes the cabin. Repairs happen at a log pile next to the cabin.

**Inside the cabin:** bed, nightstand with the father's photo and the first note, chest, fireplace, shelf with the father's old helmet, rug, and decorations found in the mine.

### Underground: the mine
- Reached through an elevator. At the entrance the player can pick **any floor already visited**.
- Each floor is a **winding tunnel generated from a seed**, different from the others, ending at the elevator down.
- **Themes change every two floors**: earth gallery, iron veins, mushroom garden, ember rift, ice grotto, ancient heart. Each has its own stone colors, decoration and accent light.
- **Resources do not come back.** Broken rocks and opened crates stay gone, so floors deplete and the player must go deeper.
- From floor 3, a **giant boulder** blocks the path and only dynamite clears it. The first one has a crate with dynamite before it.
- **Crates** drop consumables and, rarely, a decoration for the cabin.
- **Enemies**: slimes from floor 3 that hop toward the player, with variants that get faster and tougher deeper down.
- Light: dark tunnels, the helmet lamp, hanging amber lanterns, and ore crystals that **shine only when the helmet light hits them** (they do not glow by themselves), so the player can read which rock is richer.
- 12 floors; the heart is on the last one.

## 5. Core loop and systems

**Loop:** wake up, chop and mine on the surface, go down, mine, fill the bag, come back by elevator, store in the chest, upgrade at the bed, bench or anvil, sleep, go deeper.

### Tools and inventory
- **Hotbar** with number keys (1, 2, 3, ...). It starts with 3 slots (pickaxe, axe, empty). The **belt** upgrade adds slots and is visible on the character.
- **Pickaxe** breaks rocks. **Axe** cuts trees, has no upgrades and is faster on wood. Each tool only works on its own material.
- **Side inventory panel** (Tab) lists tools, consumables and bag contents. Anything except tools can be thrown away.
- **Grandfather's pickaxe** (story item) is strong from early on.

### Bag, weight and cart
- Ores go into a **bag on the character's back that visibly grows as it fills**. Bag upgrades make it bigger on the model too.
- Each material has a weight. A heavy load slows the player, and **Strength** reduces that.
- When the bag is full, the only message is "Bag full!" and the player goes home.
- Later the **cart** unlocks. The player pulls it, and it shows the pile of ore inside.

### Materials
Stone, wood (surface), copper (floor 1+), iron (2+), silver (4+), gold (6+), crystal (8+). Each one has its own icon and its own crystal color.

### Upgrades (starting values from the POC, to rebalance)
| Station | Upgrade | Effect | Example cost (level 1) |
|---|---|---|---|
| Log pile | Cabin | unlocks stations, more health | 8 wood, 6 stone |
| Bed | Strength | faster when loaded, faster swings | 10 stone |
| Bench | Bag | more capacity, bigger model | 3 wood, 4 copper |
| Bench | Belt | +1 hotbar slot, pouches on the belt | 4 wood, 4 copper |
| Bench | Cart | pull a cart (needs bag 2) | 15 wood, 10 iron |
| Bench | Dynamite x2 | consumable | 4 stone, 2 copper |
| Anvil | Pickaxe | more damage, new head color | 4 wood, 6 copper |
| Anvil | Helmet | less damage, visible on the model | 8 copper |
| Anvil | Lantern | wider helmet light | 2 wood, 5 copper |

Forging is diegetic: the character hammers the station three times with sparks and sound, then the upgrade applies.

### Consumables
- **Bread:** restores health.
- **Coffee:** restores energy and lets the player move fast even when loaded, for a while.
- **Dynamite:** placed in front of the player, with a short fuse. It breaks everything around, including giant boulders, and hurts the player if they are too close.

### Health, energy, day and night
- **Health** is a labeled bar, not hearts. **Energy** is a labeled bar too. Every bar shows its name.
- Days pass: sunrise, day, sunset, night, and the clearing's light and colors change with them. Lights turn on in the cabin at night.
- Energy drains with time and work. **Sleeping in the bed** goes to the next morning, restores health and energy and clears penalties.
- If energy runs out at night, the player **passes out wherever they are**, even in the mine, and wakes the next day **tired**: slower, weaker swings, lower max energy until they sleep properly.
- **Death** returns the player home and the bag contents are lost. Stored items are kept.

### Saving
Progress is saved automatically (levels, storage, inventory, floors reached, depleted rocks, letters, day and time).

## 6. Feel and juice (required on every interaction)
- Hit: short hitstop, small camera shake, target shake or squash, chips in the material's color, damage number, a sound per material (stone clink, wood chop, metal clang).
- Breaking: a bigger burst, dust, a physics-like crumble, and drops that pop out and fly to the player within a magnet radius.
- Pickup: a rising chime that climbs in pitch when collecting several in a row, and a small bump on the bag.
- **Tree:** sways away from each hit and drops leaves and chips. When it breaks it falls with weight, bounces, raises dust, drops logs along the trunk, then sinks away leaving a stump.
- **Grass:** bends and springs back when the player walks through it.
- **Rocks:** crack stages while being hit, then crumble into pieces with simple physics.

## 7. Characters and animation
- **Tools on the body:** axe and pickaxe hang on his back or belt and a sword at the waist, always visible. He draws the tool he needs (draw animation), keeps it in hand while repeating that action, and stows it to draw another (e.g. axe away, pickaxe out to mine).
- **Helmet only underground:** outside he goes bareheaded (hair visible); he puts the helmet on when entering the mine and takes it off when coming back.
- **Main character:** chunky, stylized adult miner (see `refs/character.jpg`): big head, beard, gloves, boots, backpack. Helmet, belt and bag change visibly with upgrades.
- **Animations:** idle, walk, run, loaded walk (heavier), swing pickaxe, swing axe, hammer at a station, pick up, eat, drink, place dynamite, get hit, pass out, sleep, climb into the elevator. Each action has its own animation, smooth blending and no sliding feet.
- **Enemies:** slimes with squash and stretch hops, an eye blink, a hit flash and a death burst.

## 8. Art direction

**Primary reference: `refs/00-main-forest.jpg`** (and `01` to `07`, all from the same game, Rabbit Story). Match this look as closely as possible.

- **Shapes:** low poly and faceted, chunky and readable. Pines are tall cones made of rough, overlapping tiers of jagged plates. Rocks are flat angular slabs and blocky boulders in cool gray with soft edges, often with moss or ivy on top.
- **Vegetation density:** the ground is never bare. Tall blocky grass blades in clumps, small square ivy and clover leaves covering the ground and climbing rocks, flower clusters (white, light blue, purple, yellow, orange), small branches and logs.
- **Palette:** deep teal and blue-greens for pines and shadows, saturated yellow-greens for grass and ivy in light, cool gray stone, warm orange-brown wood, and accent flowers. The overall tone is rich and a little dark, not pale.
- **Light:** warm sun with long soft shadows and visible light shafts, strong ambient occlusion in crevices and under plants, depth haze with bluish distance and slight depth of field, and soft bloom.
- **Surfaces:** solid colors with gentle variation. No realistic or noisy textures.
- **More references from the same game** (aim to get as close as possible):
  - `03-mushroom-path-fog.jpg`: thick soft fog and light shafts, clusters of mushrooms (red and orange dotted caps, blue caps, white puffballs), large curling vines framing the path. Use for the deeper mine themes and forest edges.
  - `04-ruins-entrance-rocks.jpg`: **model for the mine entrance**: a stone doorway with a lintel cut into a mossy rock mass, big angular gray slabs with ivy on top ringing the clearing and defining the path, lavender, yellow and white flower clumps, dark thorny twigs.
  - `05-night-ghost-hill.jpg`: night look: deep blue moonlight, a dark scene lit by a narrow lamp beam (our helmet lamp), a broken slab path, cool fog on the horizon.
  - `06-memory-photo-cutscene.jpg`: **model for story moments**: a framed photo (a 3D staged scene) appears over the blurred game with a line of dialogue and the speaker's portrait. Use it for the diary pages and memories of the father and grandfather.
  - `07-rain-village-night.jpg`: rain at night, a red-roof cabin, stepping-stone plaza, small warm lamp posts, autumn brown grass. Weather and seasonal variety for the surface.
- **Dialogue and story UI:** a short line at the bottom with a round portrait of the speaker; the current goal small in the top-right corner. Text only appears in story moments and goals, never as tutorials spread over the screen.
- **Weather:** rain (with darker grading and wet light) on some days; seasonal tint on grass (green to autumn brown).
- **Village and cabin details:** `refs/rafal-urbanski-sshot-0*.jpg` (timber frames, shingle roofs, fences, barrels, log piles, stepping stones).
- **Rules:** nothing floats, nothing intersects visibly, and every model is checked in close-up and from the game camera before it is approved.
- **Interface:** very little text on screen, clear labeled bars, a hotbar with simple flat icons in the game's palette, and stations as in-world boards or panels.

## 9. Camera and controls

**Decision (2026-11-26): point-and-click.** The game is about exploration, story and strategy, not reflexes, and must be inclusive. The player clicks/taps the ground to walk (navmesh path, natural turns), clicks trees, rocks and objects to walk to them and act, and the game controls how every move looks. Clicking somewhere unreachable makes the character look there and say a short line in a speech bubble ("Nem doido eu subo ali."). Combat uses on-screen actions (attack, defend, skills) so both hands stay engaged without needing reflexes: defending at the right moment, choosing skills. Inventory and actions live in a clean bottom bar. WASD/gamepad may exist as an optional secondary input.

(Earlier notes below are superseded where they conflict.)
- Fixed high three-quarter camera that follows the player, with a gentle lag and shake on impacts.
- WASD or arrow keys to move. Space or left click to use the selected item (hold to keep swinging). 1-9 select hotbar slots. E interacts. Q returns home from the elevator. Tab opens the inventory. Gamepad supported.

## 10. Performance
60 fps at native resolution on an M1 MacBook. Resolution comes first: lower other effects before ever lowering resolution. Heavy features such as ray tracing stay off. Scatter vegetation as instances.

## 11. Production plan (one step at a time, each validated before the next)

Every step: build one thing, check it in close-up and from the game camera (nothing floating or intersecting), send images to the person, adjust, and get approval before starting the next. Never batch several steps or send several to agents at once.

**Surface**
1. Trees (pine and broadleaf), including hit sway and the fall animation.
2. Rocks and boulders (surface rocks are mineable), including crack and crumble.
3. Grass, ivy and ground cover, flowers, with bending when walked through.
4. Ground (colors, dirt paths, stepping stones).
5. Lighting and atmosphere (sun, AO, haze, light shafts, day and night).
6. Map boundaries and layout of the clearing.

**Character**
7. Main character model.
8. Animations, one action at a time.

**Home**
9. Cabin in its damaged state, then each repair stage.
10. Stations (log pile, bed, bench, anvil) and the forging animation.
11. Items, tools and their upgrades, visible on the character.

**Underground**
12. Mine entrance and elevator.
13. Tunnel generation and the first theme, then the next themes one by one.
14. Ores, crates, boulders and dynamite.
15. Enemies.

**Story**
16. Intro cutscene, diary pages, the grandfather's pickaxe.
17. Final floor, the choice, both ending cutscenes.

**Systems** (alongside the steps that need them): inventory, bag and weight, energy and day/night, saving, audio.

## 12. Lessons from the proof of concept
- Building everything at once produced rough results. One piece at a time, validated, is the pace.
- Agents rushed and checked only scripted runs. Every model needs a visual check, and every mechanic needs to be played as a player.
- Mixing art styles (realistic textures on low poly) broke the identity. Follow section 8 strictly.
- Too much on-screen text felt artificial. Keep the interface quiet.
- Shadows flickered when the shadow update was skipped between frames. Keep sun shadows updated every frame and aligned.
- Pale, overexposed outdoor colors looked cheap. Keep the tone rich and slightly dark like the reference.
- Running several GPU-heavy jobs at once slowed the person's machine. Run one at a time and close headless sessions.

## Ideas under consideration (not decided)

### Mystical mine with a hidden civilization (2026-11-26, the person is still thinking)
- Inside the mine lives a small hidden people (working name "Mineirinhos"): little beings of stone and moss living in villages lit by crystals and mushrooms.
- The father lived among them; each village keeps a memory of him (an object, a story, a favor). The diary pages could become their conversations and memories.
- The heart of the mountain keeps their world alive: the father realized that taking it up would save his family from poverty but extinguish their world, so he stayed to protect it. The final dilemma becomes the player's.
- Creatures: some feared by the villagers (slimes feeding on crystal light), some friendly and tameable (a little stone critter that helps carry ore).
- NPCs with routines who trade, give tasks and teach recipes and upgrades; each deep floor is a different village (mushroom, crystal, ember).
- Tone: lighter and more fun day to day, emotional at the end.
