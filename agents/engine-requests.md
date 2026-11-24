# Engine requests

The one path from a game to the engine. Game sessions never change the engine on their own: the Director (or a specialist, through its report) appends a request here, and the engine owner session (`ENGINE.md`) reviews it, builds it one at a time and writes back when it is done. Check `docs/roadmap.md` first: the capability may already be planned. Ask for general capabilities (what every game could use: "a camera that can follow any entity at any distance"), never for one game's case ("a camera for my cabin").

The only exception is a small engine bugfix (a clear bug, a few lines, no new or changed API) that blocks a game: it may go to an `engine-developer` brief from the game session, listed under In progress while it runs, and it starts only when In progress is empty and `git status --short engine tools cli docs` shows nothing uncommitted. When done it moves to Done with its commit, for the engine owner to review.

Format: `- [ ] <date> <game> <what is needed, in one line> (why: <what it unblocks>)`. When done: `- [x] ... → done in <commit or doc page>: <how to use it, one line>`.

## Open

## In progress

## Done
