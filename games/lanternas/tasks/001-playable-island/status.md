# Status: Playable island

One line per brief: `B<n> <role> done|blocked|partial: <summary>` or `R<n> <role> approve|redo: <summary>`.

Scaffold game-design-director done: game folder, bible, task and briefs B1-B3; placeholder ground loads at /?game=lanternas (61 fps, no warnings).
B1 gameplay-programmer done: full loop on placeholder ground (hero, camera, lanterns, shadows, hits and respawn, lighthouse beam, win, lose, retry); headless win at 24.7 s on the placeholder route, lose at 240 s, both retry cleanly.
B2 asset-artist done: island terrain, water, trail, trees, rocks, wreck, props, lantern, lighthouse and door assets; route.js rewritten; sheet deliverables/B2-island-sheet.png.
B3 lighting-artist done: golden 17:00 to deep blue 19:00 with own sun path, moon and stars, auto exposure tuned dark, bounded lantern pools (downward spot plus glow, scaled by a dusk boost), lantern glass, flame, eyes and sparks no longer clip, beam as soft shaft plus volumetric mist; sheet deliverables/B3-mood-sheet.png.
B4 audio done: surf and wind bed that darkens with night, footsteps on sand, grass and dirt, lantern ignite and crackle, shadow hum and dissolve, hit, beam, distant ship horn on onHorn, win and lose stingers; no music bed; WAVs and sheets in deliverables/audio (not committed, 43 MB).
Fix round asset-artist done: castaway player (skinned, 16 joints), ship silhouette, five lantern variants, slope-safe meadow with grain detail, lamp room glazing; lighthouse floating top is an engine terrain-occlusion bug (not asset); sheet deliverables/B4-fix-sheet.png.
Final fix gameplay-programmer done: five lantern variants wired, procedural castaway walk/run/idle/stagger/collapse, daylight safe ring, warmer beam, ignite and beam hitches removed (1.3 s and 0.4-0.9 s to under 30 ms); scripted win, lose and retry clean.
Castaway remake asset-artist done: player rebuilt as a sculpted, baked, weight-painted castaway (same file, exports and joint names, plus a lantern joint); sheets deliverables/castaway-remake-sheet.png and castaway-remake-face.png.
Ship fix gameplay-programmer done: hand light at the new flame (0.316, 0.743, 0.201); castaway geometry, bakes and LODs ship prebuilt (scene.data body + runtime rig), two build fixes (pixel maps referenced by scene.data kept; asset modules also imported statically keep build()); build 9.4 MB brotli, first visit playable 2.3 s local / 9.0 s at 10 Mbit/s (dev 51.6 s); scripted win on the build clean.
