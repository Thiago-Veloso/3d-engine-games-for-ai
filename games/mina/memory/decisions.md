# Decisions

Newest first. Each: date, decision, reason, who decided.

## 2026-11-29: work targets placed for the game camera; west mound softened (level design director)
Five choppable pines moved (west rim ones were hidden by the camera clamp, rim cliffs and pines in front): (-9.4,-1.8)->(-7.0,-2.6), (-10.4,-6.0)->(8.6,-7.4), (-9.8,4.0)->(7.4,-1.6), (-5.6,7.0)->(-5.2,6.0), (-4.2,9.8)->(-3.0,-6.6); still 8. Mineable rock 3 (-3.4,3.2)->(-2.0,2.0) (hidden behind the south-west pines). Mound (-7.5,-3) r3.6 h1.5 -> (-8,-1.8) r3.8 h1.1: the cabin flat's blend cut its north side into a 48-52 deg wall the navmesh covered, where he got stuck near (-5.9,-4). Placement rules in the bible's Level design section.

## 2026-11-28: yard seats lowered to ~0.30 m (Director)
The character crotch is ~0.39 m and knee ~0.33 m, so on 0.38 m seats he can only perch (sit agent S1). Seats (stumps and log) go to 0.28-0.30 m; stump collider must cover the base flare and roots so feet do not enter the bark. Cheap to undo.

## 2026-11-28: lengthen the player arms ~15-20% (person)
Arms ~0.35 m shoulder to wrist are too short for a two-hand overhead grip (pickaxe, axe); hands pass in front of the face. Same pass fixes the armpit collapse (sleeve blended into torso, auto weights, no helper joint).
