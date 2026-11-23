# Engine requests

The board where Directors ask the engine for what their games need. Directors and specialists append requests; the engine owner works through them one at a time and writes back here when each is done. Check `docs/roadmap.md` first: the capability may already be planned.

Format: `- [ ] <date> <game> <what is needed, in one line> (why: <what it unblocks>)`. When done: `- [x] ... → done in <commit or doc page>: <how to use it, one line>`.

## Open

- [ ] 2026-11-23 lakeside Local lights (point light for a lantern or lamp inside the cabin) and darker ambient indoors (why: B6 interior light; today only the sun exists and interiors are lit by the sky).
- [ ] 2026-11-23 survival Remove or change one instance at runtime (why: cutting trees, picking up rocks and items).
- [ ] 2026-11-23 survival HUD widgets, interaction prompts and story/dialogue text (why: needs bars, "press E", the story).
- [ ] 2026-11-23 survival Items, inventory, stats that change over time, save/load (why: survival loop).
- [ ] 2026-11-23 all Faster loading: persistent texture cache and progressive textures (why: first load takes over a minute on a busy laptop).

## In progress

- lakeside B2 (engine-developer): walkable surfaces and interaction.
- lakeside B3 (engine-developer, planned): audio.

## Done
