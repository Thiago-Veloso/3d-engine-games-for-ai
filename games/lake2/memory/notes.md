# Notes

Things worth remembering that are not decisions.

- In play scripts, `engine` is the engine object; the debug API is `window.engine` (placePlayer, player(), audio(), setCamera). `setCamera` takes yaw in degrees and switches to fly unless `mode: 'walk'`.
- Play advances in large steps: per-frame camera deltas can exceed a meter; integrate the walker's velocity for distances (systems/footsteps.js).
- Profile numbers swing by several ms while other agents use the GPU; compare only runs made back to back.
