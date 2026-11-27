# Mina animation standard

Every animator working on the player follows this, so all motion matches. One animation per brief. Values live in code; this file says where and what they are on 2026-11-27.

## Character and rig
- Player `assets/player.js`: 1.72 m including hair (about 1.68 m to the crown), about 2.1k triangles. Joints in `PLAYER_JOINTS`: `root`, `hips`, `spine`, `chest`, `neck`, `head`, `shoulder|upperarm|forearm|hand.L/.R`, `thigh|shin|foot|toe.L/.R`, springs `hair.*`, `beard.tip`, `scarf.1/2`, `satchel`, attachments `tool.R` (right fist), `hold.L` (left fist), `back`, `belt`.
- L is the character's left (+X), front is +Z, rest rotations identity.
- Sole points in `animation/feet.js` (`PLAYER_SOLE`); seats 0.38 m high.

## Motion capture pipeline
- Source: CMU mocap BVH (cgspeed release) in `games/mina/media/mocap/` (git-ignored, list in `SOURCES.md`). Downloading new trials needs the person's go-ahead through the Director.
- Cuts in `animation/mocap/cuts.js` (`file`, `range` seconds, `loop`, `mirror`, `mode: inPlace|turn`, `events`, `amplify`). Bake: `node games/mina/animation/mocap/bake.mjs` writes `animation/mocap/clips.js` (committed).
- Retarget `animation/mocap/retarget.js` (`CMU_MAP`): scale by leg length, source ankle floor `SOURCE_FLOOR_ANKLE` 1.57, feet calibrated per clip to the sole, contacts found from sole height and speed (`contactSpeed`), feet pinned in the bake.
- Read clips with `mocapClip(name, { rate })`, data with `mocapData(name)` (`duration`, `contacts`, `events`, `hips`, `travel`, `yaw`).
- Mimed captures: CMU 79_01 ("chopping wood") has no real tool: hands side by side. Its arms are never used as reference (`MIMED` in `animcheck.js`); its legs, hips and spine are.

## Locomotion
- Game speeds `play/walk.js` `WALK`: walk 1.8 m/s, jog 3.4 m/s (after 0.4 m, paths over 4 m, until 1.6 m left), brake 5 m/s^2, turn rate 12.
- Gaits `LOCO.gaits` (`animation/player-motion.js`): walk 0.72, brisk 1.9, jog 3.3 m/s, each clip time-scaled so stride x cadence equals travel speed. The body must never travel faster or slower than its feet: cycle speed = real speed / gait speed (`st.cycle.speed`).
- Start/stop: stop clips chosen by matching the planted foot (`stopPlans`), entry within 0.7 s of the clip, scale 0.6 to 1.7.
- Turn in place over `LOCO.turnAt` 22 degrees (5 with a task), `turnL`/`turnR` clips, body yaw follows the clip's yaw curve.

## Idle
- Base: `idle` loop baked from CMU 82_08 (the only real stand-still capture we have), 7.45 s, 30 fps, frames 36 to 930: the real weight shift (hips about 4 cm sideways) and one real glance (head about 55 degrees left, held, back) inside the loop. Cut options `smooth: 0.09, smoothAll: true` (every joint and the hips position smoothed, sigma 0.09 s: the source has a 10 degree pelvis twitch in 0.15 s that reads as a hand pop) and `armsMinX: 0.29` (hands kept 0.29 m out from the hips instead of the default 0.32, which kept the arms 20 degrees off the capture; still clear of the body and the sword).
- Entering idle starts the loop at one of `IDLE.phases` 7 phases, stepping `IDLE.step` 3 per stop (counter `state.idles`, reset to 0 in `animcheck.js`), so the glance never comes at the same moment after every stop and every frame rate picks the same phase.
- Breathing: additive layer `breath` with the code clip `breathClip()` (`BREATH` in player-motion.js): three breaths 4.2, 3.9, 4.7 s (about 14 a minute, never in step with the 7.45 s loop), inhale 38% of the breath, exhale 50%, then a pause; chest -1.3 degrees (lifts), spine -0.45, neck +1.25 (the head stays level), shoulders +-1.4 up, upper arms -+0.9 so the hands barely move; depths 1, 0.75, 1.15. Weight 1 only while idle with nothing held or busy, eased at `BREATH.rate` 1.2/s.
- Feet stay planted the whole loop (contacts cover it); never add a step to idle.
- Gestures come from real capture only; other CMU stand trials here (40_10 checks a watch, 62_07 looks down at work, 86_09 hands up) do not fit the character.

## Transitions
- Inertialize: locomotion 0.3 s, to idle 0.4 to 0.5 s, sit 0.3 s, seated 0.25 s, rise 0.2 s, strike layer 0.3 s in, 0.35 s out.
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
- Reference comparison: the animcheck reference sheet (character bones white, capture cyan, matched by phase) plus `?game=mina&mocap=<clip>` (the retargeted clip beside the capture skeleton, same camera, same phase).

## Recording
- Videos 1280x720, 30 fps, MP4 (H.264, crf 22) from `motor record` WebM, in the task's `deliverables/`: `<brief>-<what>-game.mp4` (game camera, `FOLLOW`) and `<brief>-<what>-close.mp4` (close follow, offset [2.6, 1.6, 3.0], fov 40). Scenario script `deliverables/work-scenario.js` (`window.__minaView = 'game' | 'close'`, `window.__minaWork = 'pine' | 'rock'`).

## Checklist
- Feet: no slide over 2 cm while planted, no sink over 1.5 cm, no float over 2 cm.
- Travel speed equals stride x cadence; no walking in place (walker stops after 0.5 s blocked, `WALK.stall`).
- Hands on the tool within 3 cm; tool never inside the body; head on target at impact, edge first.
- Same pose at 12, 30, 60, 144 fps; same result on two runs at 60 fps.
- Springs without snaps; head not hunched; spine within 20 degrees standing, 40 acting.
- Look at it from the game camera and close, at the speed played, against the reference.
