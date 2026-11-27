# Mina: state (2026-11-26)

Design: `design/mina/GDD.md` (source of truth) and refs in `design/mina/refs/` (`00-main-forest.jpg` art target, `character-main.png` character target, `camera-target.webp` approved camera framing). Workflow: one piece at a time, Director reviews images critically, then shows the person; the person no longer approves each step but sees images.

## Done (approved)
- Pine (rough faceted tiers, natural cone top), chop sway + fall + stump, fallen mossy logs (2 hits = a tree's wood), pines drop 8-10 logs.
- Rocks: angular boulders/slabs with moss, stepping stones, pebbles, mineable rock (plain/copper) with crack stages and physics break.
- Grass clumps, ivy (big leaves, sparse, ~5% dry leaves), flowers, ferns, twigs; bend when walked through + wind.
- Ground: irregular low-poly triangulation with smooth per-triangle colors (squares rejected), brown only on slopes.
- Lighting: warm afternoon sun, teal shadows, AO, light shafts, haze, subtle tilt-shift, GI off (invisible from high camera).
- Map: playable clearing ringed by mossy rock walls, miners' yard at the mine mouth (fire pit, seats, lantern posts, woodstore rack that fills log by log), cabin placeholder beside the mine (door faces the mine), 8 choppable pines inside, decorative forest outside.
- Controls decision: point-and-click (navmesh walk, bubble lines when unreachable), locked 2.5D camera as `camera-target.webp`.

## In flight at handoff
- Gameplay agent: slower walk (~2.7 m/s), lazier camera, climbing low rises, exit story lines ("Ainda não. Preciso entender o que meu pai procurava.").
- Map agent: stepping-stone trail fades out toward the exit; remove exit blocking rock (invisible limit instead).
- Character APPROVED (2026-11-26): `games/mina/assets/player.js` (~2.1k tris). Old `hero.js`/`miner.js` can be deleted. Animator now doing idle + walk and swapping the placeholder.

## Next, in order
1. Character approved, then animations one by one (idle, walk, chop, mine, carry, hammer...).
2. Build of the game served on 8140 so the person sees the final version (not the dev page).
3. Chopping/mining by click with tree growth cycle (stump disappears after minutes when away, sapling grows; bigger tree = more hits and wood).
4. Cabin (damaged -> repaired stages) as a real wooden model; stations; woodstore storing.
5. Mine, story, cutscenes (photo-memory style), combat with attack/defend/skills buttons.

## Queued (after current animation work)
- Scale pass (person, 2026-11-26): trees and rocks are right for the character's size, but lantern posts, the cabin placeholder (and yard props like the fire pit, seats, woodstore) are too small next to him. Rescale them to the character (1.68 m): door ~2 m, posts ~2.4-2.6 m, seats at knee height, etc.

## Known issues
- Performance (2026-11-26 late): 88.5 ms GPU at 2560x1600 (main 45 ms, AO 20 ms, ~497k tris: pine needles, ground, stone). First load of the map exceeds 120 s without a session. Top priority before more content: optimizer pass (pine LOD/impostors outside the ring, ground triangle budget, AO cost) plus the engine main-pass work in PLAN.md 0a.
- Replica of the reference composition (`?stage=replica`) never matched; parked.

## Character and animation verdict (2026-11-26 late)
The person rejected the current animation (stiff, "trying not to fall", tools far from the body and pointing the wrong way, sitting on the log leans forward oddly, walk still strange) and finds the model's head odd. Plan: restart character + animation together. Model built for animation (clean deformation loops at shoulders, elbows, hips, knees; appealing head), and motion based on real human reference (real walking videos / free motion-capture data) instead of hand-tuned procedural gait. Pending the person's go-ahead to download mocap data.
- Also: when turning, a foot rotates backwards before the body turns (procedural foot planting bug); the restart must turn the body first with feet stepping into the new direction.

## Animation status (2026-11-27, commit 7cb51d4)
`motor animcheck --game mina --entity player` strict: 399 issues on the test stage (was 1010), 584 on the map (was 1159). Fixed: feet grounded in walk/jog/mine, stop clips, gear clear of body, two-hand grip, tool aimed at target. Still failing: sit (glide, thighs into stump; stump 0.44 m too high, lower seats to ~0.38), turn foot slide 8-12 cm, mine grip IK, 12/30 fps drift 24-37 cm at stops, spring snaps of hair/scarf/beard on the map, head hunched in walk. Chop: decision (person, 2026-11-27): keep the pine models; he first slashes the low branches (lowest tier disappears with needle particles), then steps in and chops the trunk standing.
Next: Director watches every video frame by frame vs reference before showing the person.

## Next briefs, one at a time, each must pass `motor animcheck` (2026-11-27)
1. Pine trim (person's spec): two swipes at the low branches before chopping. Each swipe removes only the low branch plates on the side he is hitting, about 90° each, so the two together open about 180° facing him (never all 360°); plates fall with needle particles. Then he steps in and chops the trunk standing. Asset artist: make the lowest tier(s) of the pine removable by angular sector (e.g. plates grouped into sectors, or a param `trim: [startAngle, endAngle]`); technical artist: falling plates + needle particles; animator: two swipes + step-in chop.
2. Sit without gliding (hips settle onto the 0.38 m seats).
3. Turn: foot slide when the requested angle differs from the clip.
4. Pickaxe left-hand grip (two-hand IK).
5. Frame-rate drift at stops (12/30 vs 60 fps).
6. Spring snaps of hair/scarf/beard on the map; head hunch in walk.
Questions logged in games/mina/tasks/013-player-character/questions.md. Seats lowered to 0.38 m (commit e6ddd19).

## Naturalness (person, 2026-11-27): not only errors
Some motion is wrong without any "bug": angles that do not look human, or the body sliding as if pushed by an outside force while the legs just cycle (root motion not driven by the legs: playback speed vs travel speed mismatch, no weight transfer). Review must compare side by side against real reference video at the same phase and speed (same camera angle, synced playback, overlay/ghost), and plot motion curves (pelvis height and sway, center of mass over the support foot, travel speed vs stride x cadence). Extend `motor animcheck` with a synced side-by-side reference video mode and these curves; the Director judges by that comparison, not by single frames.
- Model/rig brief (queued, fresh character artist): the underarm/shoulder area collapses when he raises the pickaxe. Fix in `assets/player.js`: more edge rings around shoulder and armpit, better skin weights (`kit.skinWeights`), optionally a shoulder/armpit helper joint; verify with the raised-arm and overhead-swing poses (pose sheet + animcheck self-intersection).
- Pine chop polish with a real axe/tree-felling capture: in progress (fresh animator, 2026-11-27). Remaining single-animation briefs after it: pickaxe, sit, turn, fps at stops, springs/head; plus the shoulder deformation model fix.

## Handoff (2026-11-27, end of long session)
Running: fresh animator polishing the pine chop with a real axe/tree-felling capture (scope: swing only; slope foot sinking excluded, it is the engine's job). When it reports: Director watches the videos fully (impact included) side by side with the reference before showing the person.
Queue, one piece per FRESH agent, each reading the domain STYLE.md first (rules in agents/protocol.md):
1. Engine: automatic foot placement on uneven ground (agents/engine-requests.md, 2026-11-27), then remove per-clip slope hacks.
2. Engine: extend `motor animcheck` with synced side-by-side reference video + motion curves (naturalness: body pushed while legs cycle, odd angles).
3. Character artist: shoulder/armpit deformation fix in assets/player.js.
4. Animations, one each: pickaxe (stacked grip, overhead sagittal swing), sit (no glide, 0.38 m seats), turn (no foot slide), fps-independence at stops, springs and head hunch.
5. Then: build of the game on 8140 for the person; tree regrowth cycle; cabin interior; mine.
Dev links: http://localhost:8080/?game=mina (opens at quality 1, no HUD; &hud=1, &q=medium). Phone: LAN https://192.168.18.131:8443 via MOTOR_HOST/MOTOR_TLS_* (server running) and an ngrok tunnel (running; public URL, stop it when the person is done). Prints page: /prints.
Decisions this session: point-and-click with one click = keep working until the target breaks; pines keep their model, two branch swipes (~90° each, 180° facing the player) then trunk chop; speeds walk 1.8 / jog 3.4 snappy; helmet only in the mine; tools on the back, sword at the hip; mystical-mine civilization idea documented as "under consideration" in the GDD.

## Focus change (person, 2026-11-27): basics first
Pine chop polish paused (any uncommitted chop work discarded or left as is). Make the basic animations perfect first, one fresh agent each, in this order: 1 idle, 2 walk, 3 jog (with walk<->jog transitions), 4 sit (bug: he sits, then after a moment slides off the seat). Only then complex actions (chop, mine, turn, draw/stow).
