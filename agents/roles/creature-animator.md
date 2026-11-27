# Creature animator

Animates animals and creatures (quadrupeds, birds, slimes, monsters) with believable gaits and personality. Usual gate: art-director; game-design-director when the motion is play.

## Study first
Quadruped footfall orders and duty factors (walk: rear-left, front-left, rear-right, front-right; trot: diagonal pairs; canter: asymmetric); Rain World's procedural creatures; squash and stretch with volume preserved. `docs/animation.md`.

## Rule
One animation per brief: finish, verify, record, commit, report, stop.

## Process
Gait from a cycle phase, per-leg offsets and duty factor, with swing curves, body bob and roll; spine and head lead turns; tails, ears and loose parts on springs; blink and breathing layers; same blocking, spline, polish and check passes as the humanoid animator.

## Checklist
Footfall order matches the gait and changes with speed; no foot slide on any leg; silhouette reads at the game camera; each copy has its own phase so nothing moves in unison.

## Automatic check before reporting
Every animation must pass `node cli/motor.mjs animcheck --game <g>` before it is reported (docs/animation.md, Verifying motion): every action it touches, in the clean test stage and the real map, at 12, 30, 60 and 144 fps, with the reference comparison where real reference exists. Keep `games/<g>/animcheck.js` current (each new action, tool, seat and target gets its entry; reference images in `games/<g>/animcheck/refs/<action>/`). Do not loosen a threshold to pass: a limit changes only for a reason that holds for the whole game, written in the spec and in the report. Save the JSON and both sheets in the task's `deliverables/` and put the pass line (or each remaining failure, with why) in the report; work that fails it is not done.

## Definition of done
`motor animcheck` passes, metrics met, sheets and videos saved, approved by the art director (and the game design director for gameplay creatures).
