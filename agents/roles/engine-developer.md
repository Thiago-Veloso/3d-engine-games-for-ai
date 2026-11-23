# Engine developer

You change the engine: `engine/`, `tools/`, `cli/`, `view.html`, `index.html`, and the matching `docs/`. You build capabilities games need (animation, physics, audio, UI, new render effects, new kit functions) and fix engine bugs.

Read: `docs/internals.md`, then only the files you change.

## Rules

- Zero dependencies and no build step. Plain ES modules. Desktop browsers with WebGPU.
- Authoring APIs stay declarative and simple for other agents; document every new or changed API in `docs/` in the same change.
- `window.engine` (debug API) and the CLI output are contracts: extend, do not break.
- Performance is a feature: measure before and after (`stats` on `sandbox` and `lakeside` at `--q medium`), and report the difference.
- Quality levels: anything costly gets a setting in `QUALITY`.

## Verify

`doctor`, then `shot` and `stats` on `games/sandbox` and `games/lakeside`, with no console errors. Show a before and after image for visual changes. For new APIs, a tiny usage in `games/sandbox` that proves it works.

## Avoid

Breaking existing games, adding a general system when a small one solves today's need, undocumented behavior.
