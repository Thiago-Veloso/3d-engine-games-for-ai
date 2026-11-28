# Mina animation standard

Every animator working on the player follows this, so all motion matches. One animation per brief. Values live in code; this file says where and what they are on 2026-11-28.

## Character and rig
- Player `assets/player.js`: 1.72 m including hair (about 1.68 m to the crown), about 2.1k triangles. Joints in `PLAYER_JOINTS`: `root`, `hips`, `spine`, `chest`, `neck`, `head`, `shoulder|upperarm|forearm|hand.L/.R`, `thigh|shin|foot|toe.L/.R`, springs `hair.*`, `beard.tip`, `scarf.1/2`, `satchel`, attachments `tool.R` (right fist), `hold.L` (left fist), `back`, `belt`.
- L is the character's left (+X), front is +Z, rest rotations identity.
- Sole points in `animation/feet.js` (`PLAYER_SOLE`); seats 0.28 m high (`SEAT` in `assets/stump.js`; his knee joint is about 0.33 m, so he sits with thighs about level, like a person on a normal chair).

## Motion capture pipeline
- Source: CMU mocap BVH (cgspeed release) in `games/mina/media/mocap/` (git-ignored, list in `SOURCES.md`). Downloading new trials needs the person's go-ahead through the Director.
- Cuts in `animation/mocap/cuts.js` (`file`, `range` seconds, `loop`, `mirror`, `mode: inPlace|turn`, `events`, `amplify`). Bake: `node games/mina/animation/mocap/bake.mjs` writes `animation/mocap/clips.js` (committed).
- Retarget `animation/mocap/retarget.js` (`CMU_MAP`): scale by leg length, source ankle floor `SOURCE_FLOOR_ANKLE` 1.57, feet calibrated per clip to the sole, contacts found from sole height and speed (`contactSpeed`), feet pinned in the bake.
- Read clips with `mocapClip(name, { rate })`, data with `mocapData(name)` (`duration`, `contacts`, `events`, `hips`, `travel`, `yaw`).
- Mimed captures: CMU 79_01 ("chopping wood") has no real tool: hands side by side. Its arms are never used as reference (`MIMED` in `animcheck.js`); its legs, hips and spine are.

## Locomotion
- Game speeds `play/walk.js` `WALK`: walk 1.8 m/s, jog 3.4 m/s (after 0.4 m, paths over 4 m, to the end of the path: the run stop brakes it), turn rate 12. One pace function `pace(w, left)` and one speed limiter `limitSpeed` are shared by the map walker and the test stage. Speed rises at most `speedUp` 3 m/s^2 (a real first step, never a shove) and falls at most `slowDown` 3 m/s^2 when the target speed drops (jog to walk on a new short path); braking follows `brakeSpeed(left)`: 3 m/s^2 down to `settle.speed` 0.6 m/s at `settle.at` 0.34 m, then the stop clip sets the speed (`walker.cap`), and the walker tracks it (`brakeFollow` 4). The walker moves in a system at order 10, before the animation (50), on the map and the test stage alike.
- Mina's legs are short (hip joint 0.58 m, thigh+shin 0.50 m), so 1.8 m/s is Froude 0.56, a very fast walk for her body. The walk keeps the real capture and lengthens the step instead of only speeding the cadence.

## Walk (`brisk`, CMU 07_12 brisk walk)
- Cut: `stride: 1.2` (forward foot and hip travel x1.2 with leg IK; step 0.60 m), `smoothAll: true` (legs smoothed 0.03 s: the pinned bake left 300-700 deg/s jitter in the shins), `fps: 60`, `armsMinX: [0.303, 0.285]` (per side: the left hand clears the sword and hips at 0.303, the right arm hangs closer, 0.303 kept it 20 degrees off the capture).
- Arms hang and swing from the shoulder: `elbow: 0.7` (retarget option: the forearm's bend from the rest pose is scaled to 70%, on `walk` and `brisk`). His arms are short (shoulder to wrist 0.31 m, hand at the top of the thigh), so the capture's 20-50 degree elbow put the fists at the belly and read as arms held up at the chest; 0.45 hangs more but leaves the capture by over 20 degrees, 0.7 is the limit the reference check allows. Gait speed 1.8 in `LOCO.gaits`, so 1.8 m/s is the pure capture at rate 1.23: cycle 0.66 s, about 180 steps a minute. `walk` (CMU 16_15, slow walk 0.72 m/s) is the low end of the blend, also `smoothAll`, `fps: 60`.
- Phase comes from distance, never from time: each frame the cycle phase advances by distance / stride at the current speed (`strideAt`), and the blend parameter is the walker's own velocity. So the body never travels faster or slower than its feet and every frame rate lands the feet at the same places.
- Retarget: a bone whose source chain skips joints (hips over LowerBack, chest over Neck) is aimed at the real source end point (`retarget.js`); before this the walk chest leaned 10 degrees forward (the "head hunched in walk").
- Feet (`feet.js` `PLANT`): planted soles are pulled onto the ground (up to 8 cm down, 2 cm up), swinging toes are kept above it, the knee aims 0.2 of the way toward the toes when bent (no foot twisted against the knee), lock blend-out 0.28 s.

## Start and stop
- Start: the first cycle phase is pose matched to the idle feet (front foot planted, toes flat, `startToe`), plus the distance already travelled; the clip switch happens after the animation update of that frame (`pendingMove`), inertialized 0.3 s.
- Stop: planned once 1.4 m before the end, predicting the phase at every distance along the braking profile; the chosen entry is the `walk` gait pose matched against CMU 16_33 (`stop`, `stop.m`), scale 0.65 to 1.5 of its travel, never within 0.15 s of a footfall in the clip, entered on the frame nearest the planned distance and switched after the animation update, inertialized 0.45 s. The stop clip then sets the walker's speed by distance, so the last step and the feet coming together are the capture's own timing. Stop cut: `smoothAll`, `smooth: 0.04`, `fps: 60`, `footTwist: -18` (feet turned out 18 degrees to follow the knees). Idle starts on the nearest frame with the overshoot added to its time.
- Gait stops per gait in `LOCO.stops`: `walk` (`stop`, look 1.4 m, entries 0-0.7 s away from footfalls by 0.15 s, inertialize 0.45 s) and `jog` (`stopRun`, look 2.6 m, entries 0-0.3 s, 0.04 s from footfalls, inertialize 0.3 s). A jog arrival (walker jogging and faster than `LOCO.jogFrom` 2.15 m/s) plans the run stop at full jog speed; the jog entry also costs the speed mismatch (`stopSpeedCost` 1 per m/s between the clip's speed at entry times scale and the walker's), so the clip takes over without a jump in speed. `WALK.jog.brake` 6 m/s^2 is only the fallback when no entry is found.
- Run stop (`stopRun`, CMU 143_02 run then stop, 3.35 m/s on his legs at entry): range 0.02-1.65 s, `contactSpeed: 0.8`, `minContact: 0.05` (running contacts are 0.1 s), arms damped (`amplify` upper arms 0.6, shoulders 0.3: the subject's arms swing back hard and hit the tools on his back), `smoothAll`, `smooth: 0.02`, `fps: 60`. Two braking steps, the feet come together, then idle.

## Jog (`jog`, CMU 35_22 run/jog)
- His 3.4 m/s is a fast run for 0.5 m legs (Froude 2; a person at the same Froude runs 4.3 m/s). The capture on his legs is 2.0 m/s at 171 steps a minute; stride via IK (`stride`) cannot lengthen a run: even x1.08 needs the hips to sink 20 cm at touchdown and toe-off.
- So the bake time-warps it (`warp: { stance: 1.67, flight: 1.11, speed: 3.4, blend: 0.04 }`): stance plays 1.67x (contact 0.13 s, the hips cross the foot at 3.1-3.6 m/s), flight 1.11x and the body travels further in the air (flight 45% of the cycle). Cycle 0.49 s, 243 steps a minute, travel = stride x cadence exactly (3.4 m/s). Legs and hips follow the warped time; spine, arms and head play the uniform time so the arm swing keeps an even speed. The baked clip keeps `srcAt` (the source frame of each key), which the reference viewer and `animcheck` use to match phases.
- Loop seam in flight (`loopFrom: [0.36, 0.41]`) and `closeInSwing`: the loop mismatch (thigh 11 degrees) is absorbed in that leg's last swing, never in a stance (a linear spread tilted the planted leg and sank the toe 3.4 cm).
- `smoothAll` with `smooth: 0.015` (0.03 sank the toe at push-off, no smoothing made hair and scarf snap), `armsMinX: 0.2`, `armsFront: [0.15, 0.2, 0.16]` (a hand within 0.16 m of the middle and 0.2 m above the hips is swung forward to 0.15 m in front, clear of the chest).
- Walk to jog and back is one blend (`LOCO.gaits` walk 0.72, brisk 1.8, jog 2.5): at 2.5 m/s and over it plays the pure jog with cadence from distance. An inertialized switch at a threshold was tried and is worse: the arms jump 90 degrees (hanging to bent).
- Tools on the back (`STOW` in player-actions.js) were moved for the run: pickaxe tilted back from its top (`[-0.075, 0.192, 0.05]`, down `[0.2, -0.96, -0.2]`) so the thighs pass under its head, axe bottom 3 cm back.

## Idle
- Base: `idle` loop baked from CMU 82_08 (the only real stand-still capture we have), 7.45 s, 30 fps, frames 36 to 930: the real weight shift (hips about 4 cm sideways) and one real glance (head about 55 degrees left, held, back) inside the loop. Cut options `smooth: 0.09, smoothAll: true` (every joint and the hips position smoothed, sigma 0.09 s: the source has a 10 degree pelvis twitch in 0.15 s that reads as a hand pop) and `armsMinX: 0.29` (hands kept 0.29 m out from the hips instead of the default 0.32, which kept the arms 20 degrees off the capture; still clear of the body and the sword).
- Entering idle starts the loop at one of `IDLE.phases` 7 phases, stepping `IDLE.step` 3 per stop (counter `state.idles`, reset to 0 in `animcheck.js`), so the glance never comes at the same moment after every stop and every frame rate picks the same phase.
- Breathing: additive layer `breath` with the code clip `breathClip()` (`BREATH` in player-motion.js): three breaths 4.2, 3.9, 4.7 s (about 14 a minute, never in step with the 7.45 s loop), inhale 38% of the breath, exhale 50%, then a pause; chest -1.3 degrees (lifts), spine -0.45, neck +1.25 (the head stays level), shoulders +-1.4 up, upper arms -+0.9 so the hands barely move; depths 1, 0.75, 1.15. Weight 1 only while idle with nothing held or busy, eased at `BREATH.rate` 1.2/s.
- Feet stay planted the whole loop (contacts cover it); never add a step to idle.
- Gestures come from real capture only; other CMU stand trials here (40_10 checks a watch, 62_07 looks down at work, 86_09 hands up) do not fit the character.

## Sit and stand (`sit`, `seated`, `rise`, CMU 13_03 high stool, refit to 0.28 m seats)
- Capture: 13_03 is a high stool (seated hips 0.88 of standing). On the 0.28 m seats his seated hips are 0.70 of standing, so the timing, torso lean (peak 38 deg, the capture's 39), arms and head are the capture's, and the legs are refit by IK: the hips go 10-12 cm lower than the capture and the knees fold more. The reference check therefore differs on thighs and shins by about 30 deg on average during the seat clips; that is the refit, not an error.
- Cuts use `base` (bake option): origin and heading at the seated frame, so the three clips share one frame and the seated hips are at the clip origin. The bake also records the body yaw (`yaw`) relative to that heading.
- One seat frame for the whole sequence (`seatRoot` in player-motion.js): anchor `A` = seat top center + `SIT.front` 0.10 m toward the seated facing `F`. Seat top always comes from a downward ray on the seat's collider (`seatTop` in walk.js; the test stage does the same), never a constant.
- Hips height = seat top + `SIT_BODY.pelvis`, computed from the rig: hips joint above the hip socket + `SIT.flesh` 0.10 (thigh radius under the socket in `assets/player.js`). Seated, the hips joint is at 0.40 m on a 0.28 m seat and the posture check measures no gap and no sinking.
- Feet forward `delta` (`seatDelta`): the seated ankles go ahead of the capture's by the larger of (a) the ankle under the knee with a level thigh (`SIT.knee` x thigh length) and (b) heels clear of the seat's base: rays along `-F` against the seat's own colliders at `SIT.probe` heights 1, 4, 8 cm above the ground, in each foot's lane, + `SIT.heel` 0.09 + `SIT.gap` 0.03. The sit's starting hips and the rise's end hips include the same delta, so feet never slide.
- Feet IK (`seatFeet`, before `plant`) for sit, seated and rise: target = posed foot raised by the hips' drop below the capture (`seatLift`) and moved by the delta (`seatE`); the knee pole keeps the posed knee plane. At the sit start each foot keeps where it stands (`carry`) and moves to its seat place only during its own swing in the clip (R 0-0.25 s, L 1.52-1.63 s). The IK fades out over `SIT.idle` after standing.
- Approach: the walker stops at `approach` = max(capture start distance, base extent in the centre lanes + heel + gap + `SIT.stance` 0.10) so the turn-in-place feet stay off the roots. Seat colliders are disabled from the click (`holdSeat`) and stay disabled while he is coming (`walker.task.seat`), sitting and rising; they come back once he is `SIT.clear` past the capsule after standing, or at once if the seat task is dropped.
- Root yaw: the inertialized hips yaw is cancelled only during `sit` (entering from the turn) and the idle settle; never across sit, seated and rise, where it popped the whole body by the clips' yaw difference.
- Rise: the entity glides under the standing spot and turns to its final facing over the rise (`riseRoot`, through the walker's drift and yaw), so nothing jumps at the end. Final facing = `F` + rise end hips yaw - the idle start frame's hips yaw (quaternion yaw, not the clip's `yaw` track). The hips' leftover offset at the hand-off fades over `SIT.idle`.
- Arms: the left upper arm eases out `SIT.armOut` 10 deg while seated and rising (`SIT.armRate` 3/s) so the hand pushing on the thigh clears the satchel.
- Seated: loops forever with the breath layer on; nothing moves the root, so he cannot slide.
- Sword: while seated (and while turning to sit) the scabbard swings out to the side (`SIT.sword`) so it clears the seat.
- Checks: `animcheck --actions sit,sitlog` (stump at (2.7,-9.3) on the map and the test stump; `sitlog` the log at (-0.8,-8.8)). Reference video on the test stage: `?mocap=play&script=sit&ref=0,0.8&seated=11&cam=-3.0,0.8,-2.75&look=0,0.62,-2.75&fov=36` (the capture skeleton in blue beside him, phase matched, `seatReference` in stages/mocap.js). Game camera: `tasks/013-player-character/deliverables/S2-seat-scenario.js` (`window.__minaSeat = 'stump' | 'log'`).

## Transitions
- Inertialize: locomotion 0.3 s, to idle 0.4 to 0.5 s, sit 0.3 s, seated 0.4 s, rise 0.3 s, idle after rise 0.45 s (starting on a known idle frame), strike layer 0.3 s in, 0.35 s out.
- Never fade a pose that moves the feet without a step; feet stay pinned by `plantFeet` on clip contacts.

## Tools and strikes (`animation/player-actions.js`)
- Grip: both hands on the handle, stacked. Left hand (`hold.L`) at the knob end, `GRIP.end` -0.05 m; right hand (`tool.R`) along the handle, `GRIP.wide` 0.34 m from the left at the top of the swing, sliding down to `GRIP.close` 0.09 m by impact (`GRIP.slide` 0.24 s), back after `GRIP.hold` 0.2 s over `GRIP.settle` 0.45 s.
- Hands by two-bone IK (`aim.R`, `grip.L`) with elbow poles `ARC.poles` [0.55, -0.6, -0.15] from each shoulder (mirrored), solved after the strike pose.
- Tool head distance from the left hand: axe 0.55 m, pickaxe 0.61 m (`TOOL_HEAD` minus `GRIP.end`).
- Body: every strike plays `mine` (CMU 79_01) full body on the `strike` layer: stance, back arch, knees bend at impact. Impact event 0.91 s of 1.55 s.
- Tool path `ARC`: handle radial from a pivot 0.14 m ahead of the shoulder midpoint, in the style's plane; ready 20 degrees (cock 15), wind up from 0.43 s before the top, top angle per style with cock 40, downswing 0.24 s accelerating (u^2), follow-through 8 degrees in 0.12 s, recovery 0.3 s. Hand radius 0.42 m at the top to 0.6 m at impact.
- Planes (`STRIKE`, local, normal vector): pickaxe and block chops sagittal [1, 0, 0], top 150; axe on a standing trunk 45 degrees [0.71, 0.71, 0] from high on the right shoulder, top 125, strike height 0.85 m, reach 0.62 m, spine lean -14; branch trim [0.5, 0.87, 0], top 115, point at 0.8 of the lowest tier radius, reach 0.8 m, lean -18.
- Edge along the swing (tool Z = plane normal x handle); at impact the head is moved onto the target point (aim weight in over 0.3 s, held 0.2 s, out over 0.35 s).
- Rhythm between swings: `WORK.recover` 0.2 to 0.45 s, seeded per target (`play/work.js`).

## Fixed step and frame rate
- Walker steering substeps at 1/120 s (`WALK.step`); springs substep in the engine. Anything that advances per frame must be per second. Events that start actions should not depend on frame boundaries; check with `--rates 12,30,60,144`.

## Springs (`SPRINGS` in player-motion.js)
- hair frequency 3.4, damping 0.85, gravity 0.6, limit 24; beard 3.8, 0.85, 0.5, 18; scarf 2.2, 0.75, 4, 45 with a chest collider r 0.17; satchel 1.9, 0.7, 3, 32 with thigh and hips colliders.

## Verifying
- `node cli/motor.mjs animcheck --game mina --entity player --actions <a> --out games/mina/tasks/<task>/deliverables/<brief>-animcheck` (both stages, all rates). Strict thresholds; never loosen one without a game-wide reason written here.
- Run headless commands one at a time; stop any `motor session` you start. Do not trust a session page reused after an earlier run: its snapshot carries the earlier state; run with no session or after `session stop`.
- Game state that the action changes must be restorable: register it with `scene.state.register` (see `play/chopping.js` `'pines'`), deep-copy on load, and never destroy entities a snapshot will need (hide them).
- Actions `jog` (long path to its end, run stop) and `jogwalk` (jog, then a short new path: jog to walk to walk stop) compare against `jog` only; blended frames between walk and jog have no single reference (an arm half way from hanging to bent is the transition, not an error).
- Known checker limit (2026-11-28, request in task 013 questions.md): foot yaw/twist in `limits` flips in a run's back kick (foot pointing down), and the real capture fails it in 40% of frames; until the engine fixes it, jog fails only there plus the low-rate items in the J1 report.
- Reference comparison: the animcheck reference sheet (character bones white, capture cyan, matched by phase) plus `?game=mina&mocap=<clip>` (the retargeted clip beside the capture skeleton, same camera, same phase).

## Recording
- Videos 1280x720, 30 fps, MP4 (H.264, crf 22) from `motor record` WebM, in the task's `deliverables/`: `<brief>-<what>-game.mp4` (game camera, `FOLLOW`) and `<brief>-<what>-close.mp4` (close follow, offset [2.6, 1.6, 3.0], fov 40; on the map the yard posts hide the character, so locomotion closes are recorded on the test stage `?mocap=play&script=stroll&off=3.8,1.2,1.2&lookh=0.55`). Jog closes `?mocap=play&script=jog|jogwalk&off=3.8,1.2,1.2&lookh=0.55`, game camera `deliverables/jog-scenario.js`. Reference: `?mocap=<clip>&rate=<game rate>&src=0,-1.1&cam=4.2,0.75,-0.55&look=0,0.62,-0.55` (character and capture side by side, same phase and speed). Scenario script `deliverables/work-scenario.js` (`window.__minaView = 'game' | 'close'`, `window.__minaWork = 'pine' | 'rock'`).

## Checklist
- Feet: no slide over 2 cm while planted, no sink over 1.5 cm, no float over 2 cm.
- Travel speed equals stride x cadence; no walking in place (walker stops after 0.5 s blocked, `WALK.stall`).
- Hands on the tool within 3 cm; tool never inside the body; head on target at impact, edge first.
- Same pose at 12, 30, 60, 144 fps; same result on two runs at 60 fps.
- Springs without snaps; head not hunched; spine within 20 degrees standing, 40 acting.
- Look at it from the game camera and close, at the speed played, against the reference.
