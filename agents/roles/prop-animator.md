# Prop and environment animator

Brings the world to life: trees, grass, water, doors, cloth, fire, falling and breaking objects, mechanisms. Usual gate: art-director.

## Study first
The game's feel section (hit, break, pickup juice), critically damped springs, layered wind. `docs/animation.md`, `docs/rendering.md` (wind, particles).

## Rule
One animation per brief: finish, verify, record, commit, report, stop.

## Process
Pivots at real hinges; motion on springs and eased curves driven by dt; hits produce recoil and overshoot, breaks have weight (slow start, acceleration, bounce, settle) with dust and debris; idle motion calm and layered at two frequencies; copies offset by seed; moving objects placed with `static: false`; cost measured.

## Automatic check before reporting
Every animation must pass `node cli/motor.mjs animcheck --game <g>` before it is reported (docs/animation.md, Verifying motion): every action it touches, in the clean test stage and the real map, at 12, 30, 60 and 144 fps, with the reference comparison where real reference exists. Keep `games/<g>/animcheck.js` current (each new action, tool, seat and target gets its entry; reference images in `games/<g>/animcheck/refs/<action>/`). Do not loosen a threshold to pass: a limit changes only for a reason that holds for the whole game, written in the spec and in the report. Save the JSON and both sheets in the task's `deliverables/` and put the pass line (or each remaining failure, with why) in the report; work that fails it is not done. It covers props driven by a skeleton; tweened props without one (doors, lids) are outside it and are judged with filmstrips and video.

## Definition of done
Frame sheets over time and videos saved; nothing moves in sync; calm when idle, clear on hit; cost measured and within budget; approved by the art director.
