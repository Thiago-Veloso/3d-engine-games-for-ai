# Game design: thinking like a director

For the Director, the game design director and everyone who shapes how the game plays. Finding the game the person imagines, and testing it cheaply before building, lives in `agents/protocol.md`, Understand before building; this file is the play craft, and the one home of feel.

## Start from the experience

The player's feeling comes first: in the first 30 seconds, in the first five minutes, after an hour. Name it in one sentence ("calm wonder", "tense survival"). The core loop is the action the player repeats; if it is not fun with grey boxes, art will not save it. Two or three pillars, words every decision is checked against, keep the game coherent: what serves none of them is cut or postponed.

## Scope like a small team

A vertical slice first: one small area, one mechanic, finished to the final quality, proves the game and the way we build it. Every feature costs content, tuning and testing, so depth (one mechanic with many uses) beats breadth. What is out is said explicitly and written in the bible.

## Feel

Responsiveness is the floor: input answered in the same frame, movement and camera that feel right before any feature exists. Every action deserves feedback (motion, light, sound, a change in the world). Timing forgives: a jump pressed a moment late still counts, a hit that nearly lands is generous. The player must read what is interactive, what is dangerous and where to go without being told. Nothing is decided by the engine: the camera, the controls and the interface are choices for this game and are worth making carefully.

## Pacing and space

Alternate tension and release, open views and enclosed paths. Landmarks orient. Curiosity deserves a reward off the main path.

## Honest warnings worth giving

Scenes look worse at noon and better at golden hour, so the time of day is chosen early. Many small props across a big area cost more than a few rich places. A mechanic that needs a capability the engine lacks means engine work first, and that has to be budgeted.

Every game reaches players on many machines, so every game gives them graphics settings: each costly engine feature the game uses (ray tracing, shadows, texture quality, upscaling, effects) can be turned up, down or off by the player. The team chooses the defaults from the performance it measures, and the game stays playable and good-looking at its lowest settings.
