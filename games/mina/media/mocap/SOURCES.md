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
| 69_17 | turn in place (downloaded 2026-11-28) | `turnL` (6.0-7.55 s: a clean two-step 90 deg left turn) |
| 69_19 | turn in place (opposite direction, downloaded 2026-11-28) | `turnR` (7.0-8.75 s: a 92 deg right turn with the head leading) |
| 69_13 | walk, turn in place (repeated) | `turn180L` (20.27-21.88 s: a 170 deg left turn in three steps, right, left, right), `turn180R` (its mirror) |
| 69_16, 69_18 | turn in place (both directions) | no longer used (69_18's 180 deg turn pivots on the ball of the foot; the turns are now built from the 90 deg clips above) |
| 75_19 | medium sit | no longer used (its hips drop to 0.37 of standing: far too deep for the 0.38 m seats on his short legs) |
| 13_03 | sit on high stool, stand up | `sit` (2.75-4.85 s: back to the stool, small step, lower with hips back and torso forward, foot shuffle), `seated` (loop in 4.9-7.45 s), `rise` (7.5-8.85 s) |
| 13_01 | sit on high stool, stand up | downloaded for comparison (approach from the side, feet go up on the stool rung) |
| 124_07 | baseball swing | `chop` (side swing into a trunk) |
| 79_01 | chopping wood | `mine` (old overhead strike, no longer played: mimed, hands side by side) |
| 80_71 | chopping wood (real two-hand handle, hands stacked 4-8 cm) | `pick` (5.40-6.42 s: one overhead strike cycle, recoil, lift, top, impact), the body of every pickaxe strike (`pickSwing`). Straight-legged; the knee bend at impact is added in the bake (`dips`). |
| 79_86 | shooting bow and arrow | `draw` (reach over the right shoulder), `stow` (reversed); mirrored `draw.m`, `stow.m` for the axe over the left shoulder |
| 64_01 | golf swing | `swing` (1.15-2.8 s: address, backswing, downswing, impact), the body of every axe swing (`axeSwing` in player-actions.js). CMU has no real axe felling capture: 79_01 and 80_71 "chopping wood" are overhead splitting (79_01 mimed), 86_04/86_05 are martial chops. A golf swing is the closest real two-handed side swing with weight transfer and hip-shoulder separation and planted feet. |

Downloaded 2026-11-28 for comparison (scratch, not kept here): 13_02, 13_05, 14_27, 14_28, 14_31, 14_32, 15_10, 75_17, 75_18, 86_10, 113_15, 143_18, 143_19. Downloaded 2026-11-28 for comparison, not used: 69_14, 69_15 (walk, turn in place repeated: they walk in circles). Downloaded for comparison, not used: 16_16, 16_35, 16_36, 16_34, 16_17, 16_19, 40_10, 140_06, 140_07, 141_20, 75_20, 141_17, 86_09, 62_07, 79_04, 143_02, 143_03, 08_05, 35_01, 16_55, 02_01.

Downloaded 2026-11-28 for quick turns (scratch, not kept here, same license): 91_54, 91_55, 91_56, 91_58 (jump turns: both feet leave the ground), 105_54/55/56 (same data as 91), 102_29 (basketball pivoting: crouched, athletic), 76_10, 36_02, 47_01 (walk, turn around: slow). None fit a quick everyday turn better than 69_13 played faster.
