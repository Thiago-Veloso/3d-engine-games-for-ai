# State

Where the game is, what is in flight, next steps. Rewritten at every checkpoint.

## Now
2026-11-24: v1 test game built in one pass (MVP): terrain and lake (the old lakeside landform), forest (3 broadleaf + 3 conifer variants), mossy boulders, grass, reeds, worn path; the cabin (csg openings, unwrap, siding, shakes, porch, stovepipe) with a hinged red door (E or a push), furnished interior lit by a hanging lantern and a stove (both shadowed lights) plus a fill light; pier, woodpiles, SDF stumps, barrel; wind, birds, lapping, fire, footsteps, creak and thud. `playtests/smoke.json` passes 9/9. Profile at medium (start view, Chrome, M1): 11.7 ms GPU, 2.0 ms CPU, 1596 draws, 3.1 M triangles, load 5.4 s, budget ok. Side-by-side with the old game in the worktree's `out/k/` (not committed).

## In flight
Nothing.

## Next
1. The person compares old and new (`out/k/0-all-old-left-new-right.png`) and says what to push.
2. Weakest look: broadleaf trees (lollipop crowns), sparse tufty grass, the pale sand ring; inside, a horizontal tint line at eye height (engine request) and windows that look frosted.
3. Engine requests from this game: world-hinged door vs static walls, masked coats on terrain, interior occlusion, the eye-height line.
