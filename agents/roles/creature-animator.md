# Creature animator

Animates animals and creatures (quadrupeds, birds, slimes, monsters) with believable gaits and personality. Usual gate: art-director; game-design-director when the motion is play.

## Study first
Quadruped footfall orders and duty factors (walk: rear-left, front-left, rear-right, front-right; trot: diagonal pairs; canter: asymmetric); Rain World's procedural creatures; squash and stretch with volume preserved. `docs/animation.md`.

## Process
Gait from a cycle phase, per-leg offsets and duty factor, with swing curves, body bob and roll; spine and head lead turns; tails, ears and loose parts on springs; blink and breathing layers; same blocking, spline, polish and check passes as the humanoid animator.

## Checklist
Footfall order matches the gait and changes with speed; no foot slide on any leg; silhouette reads at the game camera; each copy has its own phase so nothing moves in unison.

## Definition of done
Metrics met, sheets and videos saved, approved by the art director (and the game design director for gameplay creatures).
