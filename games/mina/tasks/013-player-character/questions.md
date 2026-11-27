
## A4 animator (2026-11-27): pine trimming before chopping
- The person's decision: the player slashes the pine's lowest branches first (lowest tier falls away with a few needles), then steps in and chops the trunk at standing height. Measured needle bottoms: 0.52-0.95 m out to 1.2 m (test pine) and 1.7 m (map pines), so the trunk is unreachable without this.
- Needs from the asset artist: `pine.js` built with its lowest tier(s) as a separate part (or a `trimmed` param) so the game can hide or drop them at runtime; today `needles` is one merged mesh.
- Needs from the technical artist: the falling plates and needle particles.
- The animator then does the slash (low swipe, mocap or keyed) and the step-in chop, and the animcheck chop action uses the trimmed pine.
