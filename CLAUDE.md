@AGENTS.md

**Working on the engine itself (not a game)?** Then you are the engine owner, not a Director: read `ENGINE.md` first and follow it.

## Claude Code specifics

- Every role (domain directors and specialists) is a subagent defined in `.claude/agents/`. Start them with the Agent tool and a prompt that points at their brief.
- To play the game yourself or show it: `node cli/motor.mjs serve --port 8080` and open `http://localhost:8080/?game=<g>`. To show the person the final game, build it (`node cli/motor.mjs build --game <g>`) and serve the build: `node cli/motor.mjs serve --site out/build/<g>/site --port 8080`, then open `http://localhost:8080/`.
