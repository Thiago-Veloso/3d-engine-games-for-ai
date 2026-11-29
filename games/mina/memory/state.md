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

## Sit status (2026-11-28, commit fd11fd3)
Slide-off fixed (sit/seated/rise from CMU 13_03 share one seat frame; 20 s seated, zero drift). Still failing animcheck: he perches because seats are too high for his body (decision: lower to ~0.30 m), stump flare outside its collider (feet in bark), turn pops before sitting (turn brief), fps divergence at arrival/turn. Recordings unusable: lantern post and fire-pit tripod hide the seat; next recording uses a fixed side camera or the log seat.
Next: fresh asset artist lowers seats + stump collider; then fresh animator refits sit to the new height and records clean side-view MP4s with reference.
Update (2026-11-28, commits caa8ade seats 0.28 m, 81544cf sit refit): he truly sits (hips 0.40, thighs level, lean 38 vs ref 39), rises into idle cleanly; Director reviewed S2-sit-reference.mp4 frame sheet: good. Remaining (animcheck still fails): feet touch just before first step (caused by the turn leaving feet together), toe into log bark on the stop step, 12 fps first step on a root, turn pops/slide (turn brief). Thigh/shin differ ~30 deg from CMU 13_03 (high stool); a chair-height capture would need the person's go-ahead.
Queue (person, 2026-11-28): after the turn, do chopping (pine chop, stash "paused pine chop polish") and mining (pickaxe), one fresh agent each.
Turn (2026-11-28, commit bf021e8, CMU 69_14/15/17/19): body leads, feet step into the new direction; animcheck turn passes all checks except a 12 fps rate item (6-7 cm). Turns >110 deg are two 90s. Speed 1.4x capture (90 deg ~1.1 s, 180 ~2.3 s): Director finds 180 slow for "quick and clever", asked the person. Director review: feet sometimes come close in 180s; hanging pickaxe/sword swing across the thighs. Next: chopping, then mining.
Autonomy (person, 2026-11-28): after the faster turn, continue without asking: gear swing across thighs, then chopping, then mining; one fresh agent each; Director reviews videos and sends them.
Faster turn (commit a1334e3, CMU 69_13): 45/90/180 = 0.49/0.56/0.86 s, one continuous 180, ball pivot, steps 7 cm, flows into walk, feet gap >=18 cm. Scarf stiffer game-wide. Remaining: right-hand 180 start from left-foot-forward idle (knee/ankle 42 deg off ref), 12/30/144 fps one-frame pops and slides. Next: gear swing across thighs (running), then chopping, mining.
Gear (commit 18e5c6b): tools crossed in an X on the back (handles over shoulders), sword at left-back hip angled 56 deg back, back/belt spring joints fixed-step; zero gear interpenetration in animcheck. Look issues for a later art-director pass: handle ends read as antennae from the front, sword pokes out like a stick, seated sword swings out. Next: chopping (running), then mining.
Chop C1 (commit dd79f07): full flow works (click, draw, two trims, step-in, trunk chops, fall, stow) but Director verdict: NOT good. Body from CMU 64_01 golf swing + computed arms; reads as a small club stroke, arms cross the chest, hands off the handle at impact, front knee twists, pops; on the map he chops on the far side of the crown (camera barely sees him); head/hands in low needles; 2.3 s per chop (~30 s per pine). Root: no real felling capture in CMU. Next: researcher finds a real horizontal axe-felling capture (free license); then a fresh animator redoes chop. Mining (CMU 79_01/80_71 overhead strikes fit) goes meanwhile.
Chop capture research (2026-11-28): no free game-usable felling capture without an account. Options for the person: (1) Mixamo "Heavy Weapon Swing" (two-handed diagonal, id c9c789d5-...) + "Standing Melee Attack Horizontal" for trims, free Adobe account, person downloads, files git-ignored; (2) paid UE packs (VanillaLoop Tree Chopping, RBStudio Lumberjack, Mighty Cat Woodcutting); (3) hand-key from USDA "An Ax to Grind" / Gränsfors "The Axe Book" technique. Asked the person.
Mine M1 (commit 09238bb, CMU 80_71): full flow works, real overhead swing, knees bend at impact, pick lands on target. Director: reads right, best action so far. Still wrong: hands pass in front of the face (arms ~0.35 m too short for a two-hand overhead grip), hands into chest/beard on the map, stow slides through the back, sword sticks out horizontally behind while bent over. Model findings (questions.md): arms 15-20% longer would fix the grip; armpit collapse from sleeve blended into torso + auto weights, no helper joint. Asked the person: lengthen arms (changes approved look) + chop capture choice.
Arms: person approved lengthening ~15-20%% (2026-11-28); fresh character artist running (arms + armpit).
Arms done (commit 6613b31): shoulder-wrist 0.334 -> 0.400 m, sleeves separate part bound to arm bones (jacket no longer tears overhead). Director: still cute, approved to continue. Hands can only meet at ear height overhead (big head). Next: fresh animator re-tunes mining to the new reach + jog fixes (pickaxe carry 2 cm out, left hand clears satchel).
Mine M2 (commit df73054): pick cocked over right shoulder, arms extended at impact, hands off the face; Director: reads as a real strike, good enough for now. Left upper arm grazes beard at top, stow sweeps past head, impact looks chest-high on the 0.77 m test rock. Clips.js is stale vs new arms (rebake changes all clips; not done). Next: gameplay fix so the work spot (mine and chop) is on the camera side and lit; chop waits on the person's capture choice.
Work spot W1 (commit 826d4d1): camera-side three-quarter spot (APPROACH.view in walk.js); rock 1 improved, others already ok; pine 2 (-9.4,-1.8) hidden by decorative pine/camera limits; slope near (-5.9,-4) navmesh lets him in but he gets stuck; mine animcheck 90->132 from walking over slopes. Next: level fix (pine 2 visibility, slope navmesh).
Level L1 (commit b7c24ba): 5 pines + rock 3 moved, west mound lowered (navmesh <=45 deg); all 12 targets visible from the game camera (Director checked sheet). Remaining: 2 west pines in cliff shade, west edge bare / east crowded. Queue now blocked on the person's chop-capture choice (Mixamo / paid pack / hand-key). Other open items: rebake mocap clips for new arms, engine foot placement, animcheck foot-direction false positives, fps pops.

## Handoff (2026-11-29, session end)
Done this session: sit (seats 0.28 m), turn (fast, mocap), gear on the back in an X, mine (M2), arms +20% with clean armpit, camera-side work spot, map targets visible. Chop C1 works end to end but looks bad (golf stand-in).
Waiting on the person: chop capture source (Mixamo with their account / paid lumberjack pack / hand-key from USDA "An Ax to Grind").
Then, one fresh agent each: rebake mocap clips for the new arms; engine foot placement on slopes; animcheck foot-direction false positives; fps pops at 12/30/144; art-director pass on gear look (handles like antennae, sword stick); west pines in shade; build for the person.
Person (2026-11-29): animation work frozen for now (keep what we have). Do the non-animation pending items in order: engine foot placement (running), gear look, west pines shade, build for the person. Skipped: rebake clips, fps pops, animcheck foot-direction, chop capture.
Engine foot placement (commit 2764593): on by default for humanoids (anim.footPlacement), ~11 us/char. Map ground 42->39; sit 9->17 and sitlog 0->6 worse because Mina code double-corrects (seatLift in player-motion.js, plantFeet foot lock, sit path climbs the stump). Stepping stones had no collider (asset artist adding, running). Next: small integration fix removing those Mina hacks (needed so the engine change does not regress sit), then gear look, west pines, build.
Foot hacks (commit 8566278): seatLift before engine goal; sit ground back to pre-engine (test 0, map 9 from walking over the fire pit: navmesh treats it as a step, gameplay fix pending). Next: gear look, west pines shade (+fire pit navmesh), build.
Gear look G2 (commit f0f980d): axe/pickaxe ~0.5 m with chunkier heads, handle ends just above shoulders in front view, sword shorter at 44 deg; mine stand 0.76 m. Director: better, sword still pokes back in side view (steeper hits the jogging foot); accepted for now. Next: map (west pines shade, fire pit walkable), then build.
Map L2 (commit 81f18e2): west pines moved into sun ((-1.6,6.4),(-1.0,0.4)), (10,1) pine to (10.6,2.0), west edge dressed, fire pit has invisible 0.7 m blocker (sit ground 9->0). Next: build.
Build (commit 2a63127): works, served on http://localhost:8140/ (Director checked it loads). First visit 11.6 MB / 21.7 s at 10 Mbit (player character builds 11.8 s on the player's machine); repeat 2.7 s. To fix later: reviews/ (24 MB) and mocap .bvh (40 MB) and animcheck.js ship with the site; refresh build --compare.
Build cleanup (engine rule, docs/build.md): dev folders, markdown, animcheck never ship; site 138 -> 74 MB on disk, ~12 MB compressed. Served on http://localhost:8140/.
