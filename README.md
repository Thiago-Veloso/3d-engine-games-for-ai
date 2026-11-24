# Motor 3D

A browser game engine with zero dependencies (WebGPU), built to be operated by LLM agents, and the agents that operate it.

You talk to your own coding agent (Claude Code, Codex or another) in this folder. It reads `AGENTS.md` and becomes the **Director** of your game: it discusses the game with you, splits the work into tasks and delegates each piece to its agents: domain owners who set the direction and approve the work of their area (art, game design, level design, audio, and narrative when the game wants it) and specialists who build and check (asset artist, technical artist, lighting artist, animator, UI designer, gameplay programmer, engine developer, researcher, QA, optimizer). The agents run on your own plan and tokens. Everything they make is code and text in this repository.

## Quick start

Requirements: Node 22+, a desktop browser with WebGPU (Chrome, Edge, Safari) and Chrome installed for headless renders.

```bash
node cli/motor.mjs doctor                  # checks headless WebGPU rendering
node cli/motor.mjs serve --port 8080       # then open http://localhost:8080/?game=sandbox
```

Then open your agent in this folder and say what you want to make.

## Layout

| Path | What |
|---|---|
| `AGENTS.md` | The Director's guide (Claude Code reads it through `CLAUDE.md`) |
| `agents/` | Agent roles (domain directors and specialists), the brief/report protocol, knowledge, templates |
| `engine/` | Runtime: renderer, scene, animation, audio, built-in player, debug API |
| `tools/` | Authoring kits: procedural meshes, textures, noise |
| `games/` | One folder per game. `sandbox` is the engine's own test scene |
| `cli/` | `motor` command line: serve, shot, view, stats, eval, task, context-hook |
| `docs/` | Engine reference for agents |

## Status

The engine gives general tools only (rendering, geometry and texture toolkits, animation, audio DSP and mixer, input, picking, CLI); each game writes its own rules, interface and content. Rendering, procedural authoring, the CLI and the agent layer work. Skeletal animation, physics and the rest of the AAA build plan are next (see `ENGINE.md`).
