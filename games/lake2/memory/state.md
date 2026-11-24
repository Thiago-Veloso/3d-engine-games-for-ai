# State

Where the game is, what is in flight, next steps. Rewritten at every checkpoint.

## Now
2026-11-24 (v2, after the person's first play): three asks done in one pass (MVP), see decisions.md.
- Footsteps: a real stride (0.8 m walking at 2 m/s, 1.45 m running at 4.5 m/s), heel-toe recipes per surface (grass, forest floor, dirt path, wet sand, wood, water by depth), alternating feet, no repeated take, landings.
- Fishing as the goal: the rod by the cabin door, charged cast with a landing ring, float with ripples, nibbles and a bite seen and heard, strike window, tension fight, five species by depth (the Arctic char only in deep water), catch card, goal HUD, the catch laid on the cabin table.
- Water: wading, swimming (breaststroke rhythm, bob), diving, climbing out at the pier, jumping in from the pier; underwater look (absorption, murk, Snell's window, shafts, caustics on the lake bed, motes, breath bubbles), muffled mix with a room tone.
- `playtests/v2.json` passes 28/28 (cadence, a catch, wading, swimming, diving, the underwater transition and back, a jump off the pier); `playtests/smoke.json` passes (its walk timings follow the slower walk). Shots: worktree `out/lake2-v2/` (not committed).

## In flight
Nothing.

## Next
1. The person plays v2: fishing feel (bite window, tension), walking pace, the underwater look.
2. Weak spots: the fish models are simple (torpedo-like bodies); the rod is hard to see in the porch's shade; the surface seen from below is painted in a post effect (engine request), so objects near the surface are washed by it; a jump in shows a bright haze for a moment.
3. Engine requests from this game: world-hinged door vs static walls, masked coats on terrain, interior occlusion, the eye-height line; new: depth and view ray in post effects, water from below with a fog color, an audio master filter.
