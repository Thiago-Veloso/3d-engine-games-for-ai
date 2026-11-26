# Status: main character model

One line per brief: `B<n> <role> done|blocked|partial: <summary>` or `R<n> <role> approve|redo: <summary>`.
B1 asset-artist done: skinned low poly miner (assets/miner.js, 3.2k tris, 33 joints with tool.R, hold.L, back, helmet, belt sockets), viewer stages/character.js (?hero=sheet|pose|clearing); images in deliverables/B1-*
B1 asset-artist done (rev 2): chunkier proportions, modeled hair, helmet removable ('off' default), chibi style param, game camera set to [0, 11, 13.1] -> [0, 0.9, 1.4] fov 40 (~120 px); compare image deliverables/B1-chunky-vs-chibi.png
B1 asset-artist done (rev 3): remodeled after refs/character-main.png (red vest, cream shirt, orange scarf, green trousers, tall boots, crossbody satchel, back holster, big round eyes), chunky/chibi dropped; deliverables/B1-miner-turnaround-vs-reference.png, B1-miner-on-clearing-game-camera.png
B1 asset-artist done (rev 4): rebuilt from sculpted signed distance forms decimated into big facets (rounded head with cheeks and chin, tapered limbs, waist, vest with lapels, wrapped scarf, cuffed boots, oval eyes), about 6.5k triangles; deliverables/B1-miner-turnaround-vs-reference.png
B1 asset-artist done (rev 5): open face (hair on top and back with a side part, thin sideburns, beard on jaw and chin), slimmer vest shoulders, longer thicker arms with visible forearms, smaller fists, olive trousers, wider shirt opening, about 6k triangles
B hero asset-artist done: main character rebuilt from scratch in assets/hero.js (faceted SDF parts, 4.5k tris, rig with attachments, helmet levels), viewer stages/hero.js (?hero=sheet|helmet|pose|clearing)
