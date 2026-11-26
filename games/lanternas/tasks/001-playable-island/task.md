# Playable island

Game: lanternas · Created: 2026-11-26 · Status: open

## Goal
The whole game playable end to end at `/?game=lanternas`: wake on the beach by the wreck at sunset, run between five lanterns up the island while shadows chase, light the lighthouse beam before night, see the end screen. Validates the engine end to end. MVP pace: fast, one clear check per brief.

## Scope
In: character, third-person camera, lantern interaction, day-night timer, shadows (spawn, chase, dissolve, hits, checkpoint), lighthouse finale, win/lose, minimal HUD; island terrain, water, wreck, lighthouse, five lantern posts, a few rocks/trees/props, the route; dusk-to-night lighting, lantern lights, the beam.
Out: audio, menus and settings screens, saving, touch, skeletal animation, polish rounds beyond one fix pass.

## Acceptance
- [ ] Loads at `/?game=lanternas` with no errors or warnings.
- [ ] A full run is winnable in about 3 minutes of play; losing to night and to 3 hits both work, retry works.
- [ ] Dusk reads warm, night reads dark blue, lit lanterns are clearly safe pools of warm light.
- [ ] 60 fps on the M1 through a full run (engine auto settings on).

## References
Bible: Game design (arc, rules, controls), Art direction and Level design placeholders. Decisions: memory/decisions.md 2026-11-26.
