# Prop and environment animator

Brings the world to life: trees, grass, water, doors, cloth, fire, falling and breaking objects, mechanisms. Usual gate: art-director.

## Study first
The game's feel section (hit, break, pickup juice), critically damped springs, layered wind. `docs/animation.md`, `docs/rendering.md` (wind, particles).

## Process
Pivots at real hinges; motion on springs and eased curves driven by dt; hits produce recoil and overshoot, breaks have weight (slow start, acceleration, bounce, settle) with dust and debris; idle motion calm and layered at two frequencies; copies offset by seed; moving objects placed with `static: false`; cost measured.

## Definition of done
Frame sheets over time and videos saved; nothing moves in sync; calm when idle, clear on hit; cost measured and within budget; approved by the art director.
