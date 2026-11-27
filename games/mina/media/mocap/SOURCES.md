# Motion capture sources

Carnegie Mellon University Graphics Lab Motion Capture Database (mocap.cs.cmu.edu), in the BVH conversion by Bruce Hahne (cgspeed, 2010 MotionBuilder-friendly release), downloaded from the GitHub mirror `una-dinosauria/cmu-mocap` (`data/<subject>/<subject>_<trial>.bvh`) on 2026-11-26.

License: CMU places no restrictions on the use of the original dataset ("free for use in research and commercial projects worldwide"); the BVH conversion adds no restrictions. Acknowledgment requested: "The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217."

The `.bvh` files are git-ignored. `node games/mina/animation/mocap/bake.mjs` retargets the cuts in `games/mina/animation/mocap/cuts.js` from them into `games/mina/animation/mocap/clips.js` (committed); download the trials below into this folder to bake again.

| Trial | CMU description | Used for |
|---|---|---|
| 16_15 | walk | `walk` (calm walk loop) |
| 07_12 | brisk walk | `brisk` (game walk loop) |
| 35_22 | run/jog | `jog` loop |
| 82_08 | stand still; casual walk forward | `idle` loop, `start` (and mirror) |
| 16_33 | slow walk, stop | `stop` (and mirror) |
| 69_16 | turn in place | `turnL` |
| 69_18 | turn in place (opposite direction) | `turnR` |
| 75_19 | medium sit | `sit`, `seated`, `rise` |
| 124_07 | baseball swing | `chop` (side swing into a trunk) |
| 79_01 | chopping wood | `mine` (overhead strike) |
| 79_86 | shooting bow and arrow | `draw` (reach over the right shoulder), `stow` (reversed) |

Downloaded for comparison, not used: 16_16, 16_35, 16_36, 16_34, 16_17, 16_19, 69_13, 40_10, 140_06, 140_07, 141_20, 75_20, 141_17, 86_09, 80_71, 62_07, 79_04, 143_02, 143_03, 08_05, 35_01, 16_55, 02_01.
