
## A4 animator (2026-11-27): pine trimming before chopping
- The person's decision: the player slashes the pine's lowest branches first (lowest tier falls away with a few needles), then steps in and chops the trunk at standing height. Measured needle bottoms: 0.52-0.95 m out to 1.2 m (test pine) and 1.7 m (map pines), so the trunk is unreachable without this.
- Needs from the asset artist: `pine.js` built with its lowest tier(s) as a separate part (or a `trimmed` param) so the game can hide or drop them at runtime; today `needles` is one merged mesh.
- Needs from the technical artist: the falling plates and needle particles.
- The animator then does the slash (low swipe, mocap or keyed) and the step-in chop, and the animcheck chop action uses the trimmed pine.

## J1 animator (2026-11-28): jog cannot pass `animcheck` limits; owner: engine (animcheck), via agents/engine-requests.md
- `limits` foot yaw and foot twist are measured on the flattened foot direction (`yawBetween` in `engine/debug/animcheck.js`). In a run's back kick the shin is near horizontal and the foot points down or down-back, so the flattened direction flips and reads 110-180 degrees "away from the body's facing" and 50-170 degrees "twisted against the knee". The real capture fails the same test: CMU 35_22 has its foot over 45 degrees of yaw in 68 of 170 foot-frames (worst 178).
- Request (general, any game with running, kicking or kneeling): skip or down-weight foot yaw/twist when the foot or shin is steeper than about 60 degrees from horizontal, or measure the foot against the knee's bending plane instead of the flattened direction.
- Also on the map the jog path from the animcheck spot crosses stepping stones (33 cm sink, toes into stones): that waits for the engine's foot placement on uneven ground (already requested 2026-11-27).
