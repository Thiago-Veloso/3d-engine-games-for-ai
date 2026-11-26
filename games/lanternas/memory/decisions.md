# Decisions

Newest first. Each: date, decision, reason, who decided.

- 2026-11-26 · Audio: no music bed; few soft sounds, all procedural, warm for light and cold breath for shadows; finale and stingers share the key of F so the beam, the horn and the win agree. Sound events are triggered by watching the run state from `sounds/mix.js`, with one line in `game.js`, so gameplay files stay untouched. Reason: the person found earlier synthesized sounds unpleasant; a cheap-sounding music bed would hurt more than silence. · audio.
- 2026-11-26 · Arc: wake by a wreck at sunset, five lanterns up the island as checkpoints, shadow creatures chase in the dark and dissolve in lantern light, 3 hits respawn at the last lit lantern, lighthouse beam finale with a ship turning toward the island; lose when night falls first. Reason: the person wants a clear beginning, middle and end and real tension. · Director, with the person.
- 2026-11-26 · Lean mode: one task, three builders in order (gameplay, island and assets, lighting); MVP pace, one quick gate look per brief. Reason: small game to validate the engine end to end, fast. · Director.
- 2026-11-26 · World positions shared through one data file, `world/route.js`, created by gameplay with placeholders and rewritten by the island builder. Reason: lets gameplay be built first on flat ground without blocking on the island. · game design director.
- 2026-11-26 · Retry restarts the whole run; collapse from hits respawns at the last lit lantern with the clock still running. Reason: night is the real clock, hits cost time not progress. · game design director.
