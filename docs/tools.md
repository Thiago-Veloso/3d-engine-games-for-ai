# Tools: run, look, measure

All commands: `node cli/motor.mjs <command>` (Node 22+, Chrome installed). Rendering commands start their own server and a headless Chrome with WebGPU, so they work without a window. Images go to `out/` unless `--out` is given (inside a task, write to the task's `deliverables/`).

| Command | Use |
|---|---|
| `serve --port 8080` | For a human to play: open `http://localhost:8080/?game=<g>`. |
| `doctor` | Checks that headless Chrome can render with WebGPU. Run it first if anything fails. |
| `shot --game <g> [--cam x,y,z] [--look x,y,z] [--time h] [--q low\|medium\|high\|ultra] [--size WxH] [--env '{json}'] [--out f.png]` | Screenshot of the game. Without `--cam` it uses the player start. Prints performance as JSON. |
| `view --game <g> --asset <name> [--params '{json}'] [--out f.png]` | Contact sheet of one asset: 4 views in one image, with triangle count and size. |
| `stats --game <g> [--cam ...] [--seconds 3]` | fps, GPU ms, draws, triangles, instances. |
| `eval --game <g> "<js>"` | Runs JS in the page; `window.engine` is the debug API. Returns JSON. |
| `task new --game <g> "<title>"` | Creates `games/<g>/tasks/NNN-slug/` from the template. |
| `context-hook` | Claude Code hook that reports context usage (configured in `.claude/settings.json`). |

URL parameters of `index.html`: `game`, `q`, `time`, `cam=x,y,z[,yaw,pitch]`, `look=x,y,z`, `fly=1`, `hud=0`, `size=WxH`, `paused=1`.

In the game: click for mouse look, WASD, Shift to run, Space to jump, F toggles fly (Q/E down/up), `[` `]` change the time of day, 1-4 quality, H hides the stats.

## Debug API (`window.engine`)

`ready`, `error`, `info()`, `await idle(frames)`, `getCamera()`, `setCamera({ position, target } | { position, yaw, pitch })`, `setEnv(partial)`, `setQuality(name)`, `pause(bool)`, `screenshot()` (PNG data URL), `await contactSheet(views, opts)`, `list()` (entities), `assets()` (built assets with triangles and build time), `heightAt(x, z)`.

## How to verify your work

1. Assets: `view` and look at the image yourself. Check silhouette, proportions, scale against the 1.8 m player, texture scale, seams, floating or sunken parts, the underside.
2. Scenes: at least 3 `shot`s: the player start, one far establishing view, one close-up at eye level (y about 1.7 above the ground, use `eval "window.engine.heightAt(x,z)"`). Plus one at a different `--time` when light matters.
3. Performance: `stats` at `--q medium`. Report GPU ms, draws and triangles.
4. Determinism: building twice with the same params must give the same triangle count.
5. Errors: every command prints console errors; there must be none.

Images cost context. Look at the ones that decide something, and pass paths (not images) to whoever reviews next.
