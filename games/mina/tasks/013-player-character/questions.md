
## A4 animator (2026-11-27): pine trimming before chopping
- The person's decision: the player slashes the pine's lowest branches first (lowest tier falls away with a few needles), then steps in and chops the trunk at standing height. Measured needle bottoms: 0.52-0.95 m out to 1.2 m (test pine) and 1.7 m (map pines), so the trunk is unreachable without this.
- Needs from the asset artist: `pine.js` built with its lowest tier(s) as a separate part (or a `trimmed` param) so the game can hide or drop them at runtime; today `needles` is one merged mesh.
- Needs from the technical artist: the falling plates and needle particles.
- The animator then does the slash (low swipe, mocap or keyed) and the step-in chop, and the animcheck chop action uses the trimmed pine.

## J1 animator (2026-11-28): jog cannot pass `animcheck` limits; owner: engine (animcheck), via agents/engine-requests.md
- `limits` foot yaw and foot twist are measured on the flattened foot direction (`yawBetween` in `engine/debug/animcheck.js`). In a run's back kick the shin is near horizontal and the foot points down or down-back, so the flattened direction flips and reads 110-180 degrees "away from the body's facing" and 50-170 degrees "twisted against the knee". The real capture fails the same test: CMU 35_22 has its foot over 45 degrees of yaw in 68 of 170 foot-frames (worst 178).
- Request (general, any game with running, kicking or kneeling): skip or down-weight foot yaw/twist when the foot or shin is steeper than about 60 degrees from horizontal, or measure the foot against the knee's bending plane instead of the flattened direction.
- Also on the map the jog path from the animcheck spot crosses stepping stones (33 cm sink, toes into stones): that waits for the engine's foot placement on uneven ground (already requested 2026-11-27).

## S1 animator (2026-11-28): sit and stand on the yard seats
- Seat height vs his body (owner: Director, maybe asset-artist for seats): his crotch is about 0.39 m above the ground when standing and his knee 0.33 m, so on the 0.38 m seats he can only perch (thighs sloping down). animcheck's posture check measures the underside of his hips and thighs 7.9 cm into the seat with the hips joint 0.15 m above the seat top; lifting the hips more straightens his legs into a lean. A true seated pose needs seats about 0.28-0.30 m for this character, or the strict seat gap accepted for perching.
- Stump flare and roots (owner: asset-artist): the stump's base flare (1.7 x radius at the ground) and roots reach 0.32-0.46 m from the center, so his feet in front of the seat touch bark (world check 3-11 cm). The physics collider is a plain cylinder, so neither the walker nor the feet know the flare.
- Turn in place before sitting (owner: the turn brief): the 180 degree turn at the seat uses the existing turnL/turnR clips and pops on turn -> idle (foot 13 m/s) and slides 20 cm; these are the turn's known issues, not the sit's, but they fall inside the sit action.

## S2 animator (2026-11-28): sit refit to the 0.28 m seats, what is left
- Turn in place before sitting (owner: the turn brief): unchanged, still the main failure inside the sit actions. The turn -> idle hand-off pops (foot.R 6 m/s, shin 1900 deg/s) at every seat, the turn slides a foot 18-23 cm, and it ends with the feet together; the left foot then stays there until its own step in the sit clip (1.5 s), so the feet touch (self 2.4-3.1 cm) and, on the log, the walk-in stop puts a foot into the bark before the turn.
- Arrival path (owner: walker / gameplay or level design): the game path goes to the near stand spot and then to the seat's approach point; on the log the stop step lands a toe in the log (2-6 cm). The approach point already keeps the turned feet off the roots; the stop before it does not.
- Reference check: thighs and shins differ from CMU 13_03 by about 30 deg on average during the seat clips by design (13_03 is a high stool; on 0.28 m seats his knees must fold more). A real chair-height sit capture would remove it; downloading one needs the person's go-ahead.
- 12 fps only: walking away after rising, the first step can land on a root (5.8-7 cm) and the rate comparison drifts; walk-start at low frame rate, not the seat clips.
