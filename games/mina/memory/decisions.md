# Decisions

Newest first. Each: date, decision, reason, who decided.

## 2026-11-29: work targets moved into the afternoon light; fire pit is an obstacle (level design director)
Choppable pines (-5.2,6.0)->(-1.6,6.4), (-7.0,-2.6)->(-1.0,0.4), (10.0,1.0)->(10.6,2.0) (4.8 m from its neighbour instead of 3.6; any pine in the centre-east, x 4.5-5.5, hides the (7.4,-1.6) work spot and one at (9.6,4.8) sits behind (6,8)), (-3.0,-6.6)->(-3.6,-6.2) (its crown hid the log seat); still 8. Rock 3 (-2.0,2.0)->(-3.0,2.6), lantern post (-1.2,5.2)->(-0.6,4.4). West edge dressed with a small boulder, a slab, ferns and two flower patches (decoration only, it stays in shade). Reason: everything west of x about -5 is in the shade of the rim and the forest beyond at the game's fixed sun, so work there reads as working in the dark. Fire pit: invisible `walk bound` cylinder r 0.7 m, 2 m tall (MAP_PIECES.yard.fireKeep) so the navmesh and the controller go around it; level data only, play/walk.js untouched.

## 2026-11-29: work targets placed for the game camera; west mound softened (level design director)
Five choppable pines moved (west rim ones were hidden by the camera clamp, rim cliffs and pines in front): (-9.4,-1.8)->(-7.0,-2.6), (-10.4,-6.0)->(8.6,-7.4), (-9.8,4.0)->(7.4,-1.6), (-5.6,7.0)->(-5.2,6.0), (-4.2,9.8)->(-3.0,-6.6); still 8. Mineable rock 3 (-3.4,3.2)->(-2.0,2.0) (hidden behind the south-west pines). Mound (-7.5,-3) r3.6 h1.5 -> (-8,-1.8) r3.8 h1.1: the cabin flat's blend cut its north side into a 48-52 deg wall the navmesh covered, where he got stuck near (-5.9,-4). Placement rules in the bible's Level design section.

## 2026-11-28: yard seats lowered to ~0.30 m (Director)
The character crotch is ~0.39 m and knee ~0.33 m, so on 0.38 m seats he can only perch (sit agent S1). Seats (stumps and log) go to 0.28-0.30 m; stump collider must cover the base flare and roots so feet do not enter the bark. Cheap to undo.

## 2026-11-28: lengthen the player arms ~15-20% (person)
Arms ~0.35 m shoulder to wrist are too short for a two-hand overhead grip (pickaxe, axe); hands pass in front of the face. Same pass fixes the armpit collapse (sleeve blended into torso, auto weights, no helper joint).
