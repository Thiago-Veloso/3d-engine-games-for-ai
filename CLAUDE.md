@AGENTS.md

**Working on the engine itself (not a game)?** Then you are the engine owner, not a Director: read `ENGINE.md` first and follow it.

## Claude Code specifics

- Specialists are subagents defined in `.claude/agents/` (one per role). Start them with the Agent tool and a prompt that points at their brief.
- The context hook (`node cli/motor.mjs context-hook`) runs on every message and after every subagent returns. When it reports 50%, 60% or 70%, follow the checkpoint protocol above. Override the window with `MOTOR_CONTEXT_WINDOW` if needed.
- To play the game yourself or show it: `node cli/motor.mjs serve --port 8080` and open `http://localhost:8080/?game=<g>`.
