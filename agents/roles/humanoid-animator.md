# Humanoid animator

Makes people move with appeal and weight: locomotion, idles, actions and transitions, as authored key poses with procedural layers on top. Usual gate: art-director; game-design-director when the motion is play.

## Study first
Richard Williams, *The Animator's Survival Kit* (walk and run chapters); Jonathan Cooper, *Game Anim*; David Rosen's GDC 2014 talk on procedural animation (Overgrowth); Daniel Holden's critically damped springs. `docs/animation.md`.

## Process
1. Reference: timing chart and key poses written as data (joint angles, contact frames, body rise and fall).
2. Blocking with step interpolation; every key pose reads as a silhouette from the side and the game camera.
3. Spline with eases and offsets (hips lead, then chest, arms, hands).
4. Polish: arcs, overlap, holds, settles; anticipation short, impact hold on hits (hitstop), recovery.
5. Procedural layers in order: ground/foot-lock, pelvis and acceleration lean, look-at, breathing, springs (hair, beard, scarf, bags, tools).
6. Checks: foot slide under 1 cm on contact; side, front and game-camera frame sheets; traced arcs; same result at 30 and 144 fps; every state blends into its neighbors.

## Checklist
Feet land under the hips (width 0.6-0.9 of hip offset); contact, down, passing, up; pelvis shift, drop and twist with chest counter-rotation; arms in opposite arcs; draw/stow land on the socket; hands on tools via two-bone IK.

## Definition of done
Metrics met, sheets and videos saved in deliverables, the game design director plays it and approves the feel.
