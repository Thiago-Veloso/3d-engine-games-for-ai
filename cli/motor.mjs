#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startServer } from './lib/server.mjs';
import { launch } from './lib/chrome.mjs';
import { launchSafari } from './lib/safari.mjs';
import { contextHook } from './lib/context-hook.mjs';
import { newTask } from './lib/tasks.mjs';
import { findSession, startSession, stopSession, serveSession, remotePage, telemetry as sessionTelemetry } from './lib/session.mjs';
import { decodePng, encodePng, compareImages } from './lib/png.mjs';
import { audioCommand } from './lib/audio.mjs';
import { recordCommand, cleanRec, recRoot, cameraPlan } from './lib/rec.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [cmd, ...rest] = process.argv.slice(2);
const args = parseArgs(rest);

const HELP = `motor <command> [options]

  serve [--port 8080] [--public <game>]    Serve the engine at http://localhost:<port> (open /?game=<name>; /prints: screenshots and recordings).
                                           --public: only the files needed to play that game (for sharing)
  serve --site out/build/<g>/site          Serve a game build as a static host would (precompressed files, cache headers)
  build --game <g> [--q medium]            The game as it ships to players: plays it headless once to record what it builds,
       [--seconds 4] [--record '<js>']     then writes out/build/<g>/site (bundled, tree-shaken, minified code without the
       [--out dir] [--bake false]          debug API, HUD and dev tools; baked content packs; hashed files; .br/.gz) and
       [--compare] [--runs 3]              out/build/<g>/report.json (sizes per part, what was baked or built at runtime, what
                                           to cut). --record: JS run in the recording (drive the game to content seen later);
                                           --compare: first and repeat visits of the dev path and the build in fresh browsers
                                           (load times, bytes, requests) and a still of each with a diff (docs/build.md)
  doctor                                   Check that headless Chrome can render with WebGPU (and which compressed
                                           texture formats it has: bc, astc, etc2)
  shot --game <g> [--out f.png]            Render a screenshot of a game
       [--cam x,y,z] [--look x,y,z]        Camera position and target (or --cam x,y,z,yaw,pitch)
       [--time 17.5] [--q low|medium|high|ultra|max] [--size 1280x720] [--env '{json}']
       [--before '<js>']                   JS run before the picture (engine and scene are in scope): set state, effects, UI...
       [--paused]                          Deterministic picture: no game time passes (same scene, same pixels)
       [--pathtrace 256] [--bounces 8] [--split 0.5] [--clamp 0] [--denoise 1|0] [--raw]  Path-traced reference of the same view (samples per pixel; split: raster left; denoised unless --raw)
       [--debug normals|uv|wire|overdraw|lod|cascades|lights|atlas|ao|velocity|gbuffer|scenecolor]  Debug view
       [--sweep] [--cams auto:6 | '[json]' | @cams.json] [--hours 7,12,18] [--qualities low,high] [--cell 480x270]
                                           Sweep: one labeled sheet, a row per camera (auto: eye-height viewpoints spread over the
                                           walkable area), a column per hour and quality
       [--labels | --labels parts]         Names written over the objects in view (and their parts), found by picking pixels
       [--frames 8 --step 0.125 --cols 4]  Filmstrip: frames over game time in one image (animation checks)
  --query 'k=v&k2=v2'                      Any page command: extra URL parameters for the game (read with location.search)
  --window 1440x900 --dpr 2                Any page command: browser window in CSS pixels and its devicePixelRatio, without
                                           fixing the drawn size (--size fixes it): measures a full window on a Retina screen
  record --game <g> | --asset <name>      Video of motion, headless, at a fixed frame step (no frame dropped), into out/rec/<name>/:
       [--seconds 2] [--fps 60]            video.webm + player.html (VP9, plays at the recorded rate), sheet.png (evenly spaced
       [--size 1280x720] [--dpr 1|2]       frames), flicker.png (per-pixel temporal change as a heat map, worst region boxed)
       [--cam x,y,z[,yaw,pitch]] [--look x,y,z]  and report.json with one stability number (% of steady pixels).
       [--path '[{t,position,yaw,pitch|target}]' | @path.json]  Camera path keys (seconds), linear between keys
       [--orbit cx,cy,cz] [--radius r] [--height h] [--degrees 360]  Orbit around a point (from --cam if given)
       [--crop x,y,w,h] [--magnify n]      Record one region at native resolution (CSS px of the window), enlarged
       [--q high] [--rt 1|shadows,ao] [--time h] [--env '{json}'] [--before '<js>'] [--frozen] [--motion on|off]
       [--name n] [--keep] [--sheet 8] [--mbps n] [--apng] [--rec-dir dir]  --motion: vectors from the engine (default when moving)
  record --analyze <file.webm|name>        The same sheet, flicker map and numbers for a video (a live recording: key C in
       [--crop x,y,w,h] [--rate 0.25]      the dev page and the viewer, saved by motor serve to out/rec/live-...)
  record --list | --keep <name> | --clean [<name>]  Recordings kept, marked kept, removed; cleanup also runs at every
                                           record and serve: unkept recordings older than 24 h go, oldest first past 2 GB
  diff <a.png> <b.png> [--out d.png]       Compare two images for a reviewer's eyes: a diff image (changes in red) and
       [--tolerance 4]                     numbers: score (mean difference, % of range), psnr, changed pixels
  view --game <g> --asset <name>           Contact sheet of one asset (4 views + triangle count); <name> may be an
                                           imported model in the game folder: --asset media/hero.glb
       [--params '{json}'] [--out f.png]
       [--turntable 8]                     N views around the asset instead of the 4 fixed ones
       [--inspect]                         Adds wire, normals and uv checker views, mesh problems drawn over it, a uv
                                           stretch heat map, each part's uv layout, and the inspection report
       [--uv]                              Only adds the uv layout panels
       [--views front,side,3q,eye | '[json]' | @views.json]  Views by name (front, back, left, right, side, top, under,
                                           3q, 3q-back, 3q-low, eye) or as objects { label, position, target, lens|fov,
                                           figure, debug }; named views frame the asset (and the figure) for the lens
       [--lens 50 | --fov 27]              Lens in mm (full-frame equivalent) or vertical field of view in degrees
       [--figure 1.8 | '{json}']           A reference human figure of that height: { height, pose: stand|sit, seat, at, yaw }
       [--debug normals] [--cols 2] [--cell 640x400]
       [--env '{json}'] [--lights '[json]']  Environment (time, sun, clouds, haze, exposure, sky...) and local lights for
                                           every view; positions in the asset's space
       [--lighting @lights.json] [--lit a,b]  Named lightings { name: { label, env, lights, rendering } }: each view is
                                           drawn under each one (or those --lit names); a view may name its own "lighting"
       [--rendering '{json}']              Rendering features for the sheet (antialias, ao, ssr, textures)
       [--lod 2 | all] [--zoom 4]          Force a level of detail (all: each view once per level); inspection zoom that
                                           magnifies without changing the level drawn; every label names the level drawn
       [--ortho]                           Named views become orthographic (also ortho-front, ortho-side, ortho-back,
                                           ortho-left, ortho-top): true proportions, no perspective
       [--reference '{json}' | @ref.json]  A reference image behind/over the asset, orthographic, at true scale: one or a
                                           list of { image, view: front|side|back|left, crop: [x,y,w,h], height, ground,
                                           centerX, opacity, modes: [ref, model, over, silhouette], background, tolerance };
                                           silhouette compares the outlines (IoU, width per height band) in the summary
       [--silhouette]                      Every view drawn as a black silhouette on white (compare outlines)
       <name> may also be a module path from the repository root: --asset lab/chair/chair (no --game needed)
  measure --image <file> --height 1.75     The silhouette of a reference image (background found from its borders or
       [--rows 24] [--crop x,y,w,h]        alpha) measured at a known height: width, left and right per height row, in
       [--tolerance 30] [--background auto|#hex|alpha] [--center px] [--out f.png]  meters, as JSON, and an image with
                                           the mask and the rows drawn (PNG read in Node; other formats through Chrome)
  view --game <g> --pieces                 Comparison sheet of the scene's pieces: every distinct asset the game placed (named
       [--match regex] [--max 24]          assets and glTF files; inline builders are listed as left out), side by side at the
       [--min-size 0.05]                   same scale and light, tallest first, rows when many, labeled, with a 1.8 m figure
                                           (--figure false to drop it); every view option applies. Default out/<g>-pieces.png
  inspect --game <g> --asset <name>        Mesh report of each part, in Node (no browser, fast): triangles, bounds,
       [--params '{json}'] [--uv2]         closed or open edges, non-manifold, degenerate faces, normals, uv stretch,
       [--resolution 1024]                 overlap, charts, texel density, and a list of issues
  texture --game <g> --recipe <name>       One texture recipe as a sheet: albedo, normal, ao, roughness, metallic, height,
       [--file surfaces | --module /path.js] a 3x3 tiling and the mips, plus numbers per channel (min/mean/max), seam,
       [--params '{json}'] [--seed 1]       repetition, GPU or CPU and ms. --lit: a lit preview (floor, sphere, box) at
       [--size 1024] [--lit] [--scale 1]    --scale meters per tile; --compare <file>: byte difference against the same
       [--compare surfaces-cpu]             recipe in another module (a GPU port against its JS original)
  stats --game <g> [--cam ...] [--seconds 3] Performance numbers as JSON
  profile --game <g> [--cam ...] [--q medium] Frame cost of each feature (shadows, reflection, water, alphaTest, maxDistance, terrain, sky, particles, bloom,
                                           and when on: taa, ao, ssr, lightShadows, transparent, probes), top materials, load time, budget check
       [--seconds 3] [--budget-gpu 12] [--out f.json]
  profile --game <g> --path '[{t,position,yaw,pitch|target}]' | @path.json   Fly a camera path in real time (or --orbit cx,cy,cz
       [--orbit ...] [--seconds 10]        [--radius r] [--height h] as in record) and report frame, CPU and GPU p50/p95/p99,
       [--laps 2] [--hitch 33] [--cold]    each hitch with time, place, view and cause (pipeline compile, texture build,
                                           streaming, static rebuild, lod or asset build, upload, GC, cpu), per path segment and
                                           per lap. --cold: start without waiting for the scene to settle; --hitch: threshold ms
  baseline [--plan perf/baseline-plan.json] A few numbers to compare after every performance change: each scene of the plan looks one
       [--scenes a,b] [--qualities high]   way, then the other, at quality high with ray tracing off and on (1280x720, one run, a few
       [--rt off,on] [--windows 1280x720]  minutes): frame p50/p95/p99, GPU ms per pass, CPU ms per system and renderer step, draws,
       [--runs 1] [--compare old.json]     triangles, pixels, memory, dev load. Writes perf/baseline-<date>.json and a short .md (--out);
       [--merge f.json] [--out f.json]     --compare <old.json> adds the delta; --merge <f.json> replaces only the cases measured now
  baseline diff <before.json> <after.json> The delta between two baselines as a Markdown table
  audio --module <file.js> [--export x]    Render a sound recipe in Node (no browser) to a WAV, a sheet (waveform and
       [--params '{json}'] [--seed 1]      spectrogram, PNG) and numbers (JSON): peak, true peak, RMS, loudness (LUFS
       [--variants 4] [--repeat 2]         integrated, momentary and short-term max, range), crest, attack, decay times,
       [--out out/audio/x.wav]             onsets, spectrum (centroid, rolloff, flatness, energy split, peaks, third-octave
                                           bands), stereo, loop seam. --variants: takes 0..n-1 in a row; --repeat: a loop
                                           played n times, to hear its seam. A module whose export is a function
                                           (dsp, tools) => { channels, sampleRate } renders a whole mix or scene
  audio --file <x.wav> [--compare y.wav]   The same numbers and sheet for a WAV (a reference recording), or two side by side
  audit --game <g> | --asset <path>       Offenders as JSON, each with name, entity, part, coordinates and numbers: floating or
       [--height 1.8] [--checks a,b]       sunk objects, interpenetration (between objects; between parts of one asset),
       [--sheet f.png] [--views 8]         colliders that miss the visible shape or none at all, sizes wrong for the body height
       [--spacing 1] [--max 200]           (doors, seats, tables, steps by name; --rules @rules.json), low headroom over walkable
       [--rules @r.json] [--out f.json]    floors, implausible albedo/roughness/metallic, different things sharing a material or
                                           texture, broken geometry. --sheet renders the first offenders with a marker
  session start [--game g] [--port 8130]   Keep one server and one headless Chrome page open (out/session/): shot, view, texture,
       [--idle 30]                         stats, profile, eval and audit then use that page and reload it only when files changed,
  session stop | status                    the URL differs or an earlier command changed its state (--fresh: a new Chrome anyway).
  session telemetry [--since 120]          Frame times and hitches with causes sent by any browser playing /?game=<g>&telemetry=1
                                           from the session's server (a person playing). Stops itself after --idle minutes unused.
  api [<topic>[.<key>]] [--json]           Settings of an engine call with type, range, default and meaning, from the option
                                           schemas the engine validates against (environment, rendering, material, light, add,
                                           decal, grass, outline, gpuAnimation, toScreen...). No topic: the list. In Node, instant
  eval --game <g> "<js>"                   Evaluate JS in the running page (window.engine is the debug API)
  anim [--game <g>] [--entity id|name]     Animation review sheet of a character: side, front and top orthographic views (and
       [--clip c] [--seconds s] [--frames 8] --cam/--look) as frame sheets with onion skin, joint arcs (head, hands, feet),
       [--views side,front,top] [--joints ..] foot contacts on a timeline with slide in cm, joint speed spikes (pops) and a 30
       [--feet ..] [--ground-speed v]        vs 144 fps consistency check; writes <out>.png and <out>.json (docs/animation.md)
  animcheck --game <g> [--entity name]     Automatic animation verifier: drives the character through each action of the game's
       [--actions walk,sit] [--stages a,b]   games/<g>/animcheck.js (stages: a clean test stage, the real map) and reports failures
       [--rates 12,30,60,144] [--checks ..]  with timestamps: feet sinking, floating or sliding; body, tool and world interpenetration;
       [--thresholds k=v,.. | @t.json]       tool grip and facing; joint limits and flips; pops at transitions; posture; culling and
       [--no-sheet] [--out f]                camera visibility; rate stability; pose difference against a reference matched by phase.
                                           Writes <out>.json, <out>-<stage>-issues.png and <out>-<stage>-reference.png; exits 1 on
                                           any failure (docs/animation.md, Verifying motion)
  task new --game <g> "<title>"            Create a task folder from the template
  context-hook                             Claude Code hook: reports context usage to the Director

  --browser chrome|safari                  Any page command (doctor, shot, view, stats, profile, eval) in that browser.
                                           Safari uses macOS safaridriver; enable it once: \`safaridriver --enable\` and
                                           Safari Settings > Developer > Allow remote automation. Default chrome (headless).

Images go to out/ by default. Every render command prints a JSON summary. Page commands exit with code 1 when the
engine reported errors (WebGPU validation, shader compilation; also in window.engine.info().errors) or the console
had errors; engine warnings (unknown option keys...) are printed but do not fail.`;

const commands = {
  help: async () => console.log(HELP),
  serve: async () => {
    if (typeof args.site === 'string') {
      const { startStatic } = await import('./lib/build/static.mjs');
      const { url } = await startStatic(path.resolve(args.site), Number(args.port || 8080));
      return console.log(`Game build served as static files at ${url.replace('127.0.0.1', 'localhost')}/ (precompressed .br/.gz, hashed files cached for a year)`);
    }
    const publicGame = typeof args.public === 'string' ? args.public : null, recDir = recRoot(ROOT, args['rec-dir']);
    try { const c = cleanRec(recDir); if (c.removed.length) console.log('rec cleanup: removed ' + c.removed.join(', ')); } catch {}
    const prints = publicGame ? null : (await import('./lib/prints.mjs')).createPrints(ROOT);
    const { url } = await startServer(ROOT, Number(args.port || 8080), { quiet: !args.verbose, publicGame, recDir, routes: prints?.route });
    if (publicGame) console.log(`Public mode: only the files needed to play "${publicGame}" at ${url.replace('127.0.0.1', 'localhost')}/?game=${publicGame}`);
    else { console.log(`Engine served at ${url.replace('127.0.0.1', 'localhost')}  (games: ${listGames().join(', ')}); screenshots and recordings at ${url.replace('127.0.0.1', 'localhost')}/prints`); prints.start(); }
  },
  build: async () => {
    const game = need('game');
    const { buildGame } = await import('./lib/build/build.mjs');
    const out = typeof args.out === 'string' ? path.resolve(args.out) : undefined;
    const report = await buildGame(ROOT, game, { quality: args.q || 'medium', out, seconds: Number(args.seconds ?? 4), script: typeof args.record === 'string' ? args.record : '', bake: args.bake !== 'false', bandwidth: Number(args.bandwidth ?? 10), log: (m) => console.error(m) });
    if (args.compare) {
      const { compareBuild } = await import('./lib/build/measure.mjs');
      report.compare = await compareBuild(ROOT, game, { quality: args.q || 'medium', site: path.join(ROOT, report.out), images: path.join(ROOT, 'out', 'build', game), log: (m) => console.error(m), runs: Number(args.runs || 3), networks: String(args.networks || 'local,10').split(',').map((x) => (x === 'local' ? 0 : Number(x))) });
      fs.writeFileSync(path.join(ROOT, 'out', 'build', game, 'report.json'), JSON.stringify(report, null, 2));
    }
    console.log(JSON.stringify(report, null, 2));
  },
  doctor: async () => withPage('/cli/probe.html', {}, async (page) => {
    for (let i = 0; i < 100 && !(await page.evaluate('window.probe?.done')); i++) await sleep(100);
    const r = await page.evaluate('({ ok: window.probe.ok, adapter: window.probe.adapter, timestampQuery: (window.probe.features || []).includes("timestamp-query"), compressedTextures: ["bc", "astc", "etc2"].filter((f) => (window.probe.features || []).includes("texture-compression-" + f)), error: window.probe.error })');
    r.browser = browser();
    console.log(JSON.stringify(r, null, 2));
    if (!r.ok) process.exitCode = 1;
  }, { session: false }),
  shot: async () => {
    const game = need('game');
    if (args.sweep) return sweepShot(game);
    const out = outPath(args.out, `${game}-shot.png`);
    await withPage(gameUrl(game, { paused: !!args.paused }), sizeOf(), async (page) => {
      const info = await readyPage(page);
      if (args.env) await page.evaluate(`window.engine.setEnv(${args.env})`);
      if (args.before) await page.evaluate(`(async () => { const engine = window.engine.engine, scene = engine.scene; ${args.before} })()`);
      await page.evaluate('window.engine.idle(6)');
      let pathInfo = null;
      if (args.pathtrace) await page.evaluate(`window.engine.pathTrace(${JSON.stringify(ptArgs(256))})`, { timeout: 1800000 }).then((r) => { pathInfo = r; });
      let labels = null, light = null;
      const lightOpt = lightArg();
      const png = args.labels && !args.frames ? await page.evaluate(`window.engine.labeledScreenshot(${JSON.stringify({ parts: args.labels === 'parts', max: Number(args['max-labels'] || 40), light: lightOpt })})`, { timeout: 600000 }).then((r) => { labels = r.labels; light = r.light || null; return r.image; })
        : args.frames ? await page.evaluate(`window.engine.filmstrip(${JSON.stringify({ frames: Number(args.frames), step: Number(args.step || 0.2), cols: Number(args.cols || Math.min(4, Number(args.frames))), title: game + ' every ' + (args.step || 0.2) + ' s' })})`, { timeout: 600000 })
        : await page.evaluate(`window.engine.capture(${JSON.stringify({ light: lightOpt })})`, { timeout: 600000 }).then((r) => { light = r.light; return r.image; });
      fs.writeFileSync(out, Buffer.from(png.split(',')[1], 'base64'));
      const lightFile = light ? writeLight(out, light) : null;
      console.log(JSON.stringify({ image: path.relative(process.cwd(), out), ...(light ? { light: light.line, lightStats: lightFile } : {}), ...summary(await page.evaluate('window.engine.info()')), ...(pathInfo ? { pathTrace: pathInfo } : {}), loadInfo: info.loadMs + ' ms', ...(labels ? { labels } : {}) }, null, 2));
    }, { mutates: !!(args.before || args.env || args.frames || args.pathtrace) });
  },
  view: async () => {
    const pieces = args.pieces ? await scenePieces() : null;
    const assets = need('asset').split(',').map((x) => x.trim()).filter(Boolean), files = assets.map(assetFile), file = files[0], asset = assets[0];
    const game = files.every(Boolean) ? (args.game && args.game !== true ? args.game : 'sandbox') : need('game');
    const out = outPath(args.out, `${assets.map((a, i) => (files[i] ? path.basename(files[i], '.js') : a.replace(/[^\w.-]+/g, '-'))).join('+')}.png`);
    const q = new URLSearchParams({ game, asset: assets.map((a, i) => (files[i] ? '/' + path.relative(ROOT, files[i]).split(path.sep).join('/') : a)).join(','), params: args.params || '{}', q: args.q || 'high' });
    if (browser() === 'safari') q.set('capture', '1');
    if (args.inspect || args.uv) q.set('inspect', '1');
    if (args.pathtrace) q.set('ptsamples', String(Number(args.pathtrace) > 1 ? Number(args.pathtrace) : 64));
    if (args.pathtrace) { const o = ptArgs(64); q.set('ptbounces', String(o.bounces)); q.set('ptclamp', String(o.clamp)); q.set('ptdenoise', o.denoise === false ? '0' : String(o.denoise === true ? 1 : o.denoise)); }
    if (args.compress) q.set('compress', args.compress === 'false' ? '0' : '1');
    const [cw, ch] = typeof args.cell === 'string' ? args.cell.split('x').map(Number) : [0, 0];
    const opts = { turntable: Number(args.turntable || 0), inspect: !!args.inspect, uv: !!args.uv, views: viewsArg(args.views), lens: num(args.lens), fov: num(args.fov),
      figure: figureArg(args.figure), debug: args.pathtrace ? 'pathtrace' : typeof args.debug === 'string' ? args.debug : '', cols: Number(args.cols || 0), width: cw, height: ch,
      ortho: !!args.ortho, silhouette: !!args.silhouette, reference: refArg(args.reference),
      env: jsonArg(args.env), lights: jsonArg(args.lights), lighting: jsonArg(args.lighting), lit: typeof args.lit === 'string' ? args.lit : null, rendering: jsonArg(args.rendering), lod: args.lod === 'all' ? 'all' : num(args.lod) ?? null, zoom: num(args.zoom) ?? null, light: lightArg() };
    await withPage('/view.html?' + q, { width: 1280, height: 860 }, async (page) => {
      await readyPage(page);
      const r = await page.evaluate(`window.viewer.sheet(${JSON.stringify(opts)})`, { timeout: args.pathtrace ? 3600000 : 180000 });
      fs.writeFileSync(out, Buffer.from(r.image.split(',')[1], 'base64'));
      const { light, ...rest } = r.info;
      console.log(JSON.stringify({ image: path.relative(process.cwd(), out), ...(light ? { light: light.map((x) => `${x.view}: ${x.line}`), lightStats: writeLight(out, light) } : {}), ...(pieces ? { pieces } : {}), ...rest }, null, 2));
    }, { mutates: true });
  },
  texture: async () => {
    const game = need('game'), recipe = need('recipe');
    const out = outPath(args.out, `${game}-texture-${recipe}.png`);
    const module = args.module || `/games/${game}/textures/${args.file || 'surfaces'}.js`;
    const q = new URLSearchParams({ game, texture: recipe, module, params: args.params || '{}', seed: String(args.seed || 1), scale: String(args.scale || 1), q: args.q || 'high' });
    if (browser() === 'safari') q.set('capture', '1');
    await withPage('/view.html?' + q, { width: 1280, height: 860 }, async (page) => {
      await readyPage(page);
      const ref = { recipe, module, params: JSON.parse(args.params || '{}'), seed: Number(args.seed || 1) };
      const r = await page.evaluate(`window.engine.texture(${JSON.stringify(ref)}, { size: ${Number(args.size || 1024)}, sheet: true })`, { timeout: 180000 });
      fs.writeFileSync(out, Buffer.from(r.sheet.split(',')[1], 'base64'));
      const res = { image: path.relative(process.cwd(), out), recipe: r.recipe, kind: r.kind, size: r.size, ms: r.ms, stats: r.stats };
      if (args.lit) {
        const lit = out.replace(/\.png$/, '-lit.png');
        const v = await page.evaluate(`window.viewer.sheet({ turntable: 0 })`, { timeout: 180000 });
        fs.writeFileSync(lit, Buffer.from(v.image.split(',')[1], 'base64'));
        res.lit = path.relative(process.cwd(), lit);
      }
      if (args.compare) {
        const other = { ...ref, module: args.compare.startsWith('/') ? args.compare : `/games/${game}/textures/${args.compare}.js` };
        res.compare = await page.evaluate(`window.engine.textureDiff(${JSON.stringify(ref)}, ${JSON.stringify(other)}, { size: ${Number(args.size || 1024)} })`, { timeout: 180000 });
      }
      console.log(JSON.stringify(res, null, 2));
    }, { mutates: true });
  },
  measure: async () => {
    const file = path.resolve(need('image')), height = Number(need('height'));
    const { silhouette, profile } = await import('../tools/view/reference.js');
    let img;
    if (fs.readFileSync(file).subarray(0, 4).toString('hex') === '89504e47') img = decodePng(fs.readFileSync(file));
    else await withPage('/cli/probe.html', { width: 320, height: 200 }, async (page) => {
      const rel = '/' + path.relative(ROOT, file).split(path.sep).join('/');
      if (rel.startsWith('/..')) throw new Error('the image must be inside the repository to be read through the browser');
      const r = await page.evaluate(`(async () => { const m = await import('/tools/view/reference.js'), im = await m.loadImage(${JSON.stringify(rel)}); let s = ''; const u = new Uint8Array(im.data.buffer); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return { width: im.width, height: im.height, b64: btoa(s) }; })()`, { timeout: 60000 });
      img = { width: r.width, height: r.height, data: new Uint8Array(Buffer.from(r.b64, 'base64')) };
    }, { session: false });
    const crop = typeof args.crop === 'string' ? args.crop.split(',').map(Number) : null;
    const opts = { crop, height, rows: Number(args.rows || 24), tolerance: Number(args.tolerance || 30), background: typeof args.background === 'string' ? args.background : 'auto', centerX: args.center !== undefined ? Number(args.center) : null };
    const sil = silhouette(img, opts), r = profile(sil, opts);
    const out = outPath(args.out, path.basename(file).replace(/\.\w+$/, '') + '-measure.png');
    const { label } = await import('./lib/video.mjs'), W = sil.width, H = sil.height, scale = Math.max(1, Math.round(900 / H)), OW = W * scale, OH = H * scale;
    const src = crop ? (await import('../tools/view/reference.js')).cropImage(img, crop) : img, pix = new Uint8Array(OW * OH * 4);
    for (let y = 0; y < OH; y++) for (let x = 0; x < OW; x++) {
      const i = Math.floor(y / scale) * W + Math.floor(x / scale), o = (y * OW + x) * 4, on = sil.mask[i];
      pix[o] = on ? src.data[i * 4] * 0.35 + 140 : src.data[i * 4] * 0.4; pix[o + 1] = on ? src.data[i * 4 + 1] * 0.35 + 20 : src.data[i * 4 + 1] * 0.4; pix[o + 2] = on ? src.data[i * 4 + 2] * 0.35 + 30 : src.data[i * 4 + 2] * 0.4; pix[o + 3] = 255;
    }
    const mpp = r.metersPerPixel, cx = r.pixels.centerX, ground = sil.bbox.y1 + 1, img2 = { width: OW, height: OH, data: pix };
    for (const row of r.rows) {
      const yp = Math.round((ground - row.y / mpp) * scale);
      for (const [a, b] of row.segments || []) for (let x = Math.round((a / mpp + cx) * scale); x < Math.round((b / mpp + cx) * scale); x++) if (x >= 0 && x < OW && yp >= 0 && yp < OH) { const o = (yp * OW + x) * 4; pix[o] = 255; pix[o + 1] = 230; pix[o + 2] = 0; }
      if (yp >= 0 && yp < OH - 20) label(img2, `${row.y.toFixed(2)} ${row.width.toFixed(2)}`, 2, Math.max(0, yp - 10), 1);
    }
    for (let y = 0; y < OH; y++) { const x = Math.round(cx * scale), o = (y * OW + x) * 4; if (x >= 0 && x < OW) { pix[o] = 80; pix[o + 1] = 200; pix[o + 2] = 255; } }
    fs.writeFileSync(out, encodePng(img2));
    console.log(JSON.stringify({ image: path.relative(process.cwd(), out), ...r, rows: '@rows' }, null, 2).replace('"@rows"', '[\n' + r.rows.map((x) => '    ' + JSON.stringify(x)).join(',\n') + '\n  ]'));
  },
  inspect: async () => {
    const asset = need('asset'), file = assetFile(asset), game = file ? args.game || null : need('game');
    if (/\.(glb|gltf)$/i.test(asset)) throw new Error('imported models are inspected in the browser: motor view --game <g> --asset ' + asset + ' --inspect');
    const { kit } = await import('../engine/assets/library.js');
    const mod = await import(file || path.join(ROOT, 'games', game, 'assets', asset + '.js'));
    const build = mod.build || mod.default;
    if (!build) throw new Error(`asset ${asset} has no build() export`);
    const t0 = performance.now(), res = await build(JSON.parse(args.params || '{}'), kit), buildMs = Math.round(performance.now() - t0);
    const parts = (res.parts || [res]).filter((pt) => pt.mesh || pt.data);
    const opts = { uv: args.uv2 ? 'uv2' : 'uv', resolution: Number(args.resolution || 1024) };
    const report = parts.map((pt, i) => ({ part: pt.name || pt.mesh?.name || pt.material?.name || `part ${i}`, ...kit.inspect(pt.mesh || pt.data, { ...opts, scale: pt.material?.scale || 1 }) }));
    let whole;
    if (parts.length > 1) {
      const all = kit.Mesh.merge(...parts.map((pt) => (pt.mesh ? pt.mesh.clone() : kit.Mesh.fromData(pt.data))));
      const w = kit.inspect(all, opts);
      whole = { topology: w.topology, faces: w.faces, issues: w.issues.filter((x) => !/uv/.test(x)) };
    }
    const issues = report.reduce((n, r) => n + r.issues.length, 0);
    const { estimateTextures } = await import('../engine/render/texmemory.js');
    const specs = [...new Map(parts.map((pt) => pt.material || {}).map((m) => [JSON.stringify(res.compress !== undefined && m.compress === undefined ? { ...m, compress: !!res.compress } : m), m])).keys()].map((k) => JSON.parse(k));
    const textures = estimateTextures(specs, { textureSize: Number(args['texture-size'] || 1024) });
    console.log(pretty({ game, asset, params: JSON.parse(args.params || '{}'), buildMs, parts: report.length, triangles: report.reduce((s, r) => s + r.triangles, 0), issues, textures, ...(whole ? { whole } : {}), report }));
  },
  diff: async () => {
    const [aPath, bPath] = args._;
    if (!aPath || !bPath) throw new Error('usage: motor diff <a.png> <b.png> [--out d.png] [--tolerance 4]');
    const a = decodePng(fs.readFileSync(path.resolve(aPath))), b = decodePng(fs.readFileSync(path.resolve(bPath)));
    const r = compareImages(a, b, { tolerance: Number(args.tolerance ?? 4) });
    const out = outPath(args.out, path.basename(bPath, '.png') + '-diff.png');
    fs.writeFileSync(out, encodePng(r.image));
    console.log(JSON.stringify({ a: path.relative(process.cwd(), path.resolve(aPath)), b: path.relative(process.cwd(), path.resolve(bPath)), size: [a.width, a.height],
      score: r.score, psnr: Number.isFinite(r.psnr) ? r.psnr : 'identical', changed: r.changed + '%', maxDiff: r.maxDiff, diffImage: path.relative(process.cwd(), out) }, null, 2));
  },
  stats: async () => {
    const game = need('game');
    await withPage(gameUrl(game), sizeOf(), async (page) => {
      await readyPage(page);
      await page.evaluate('window.engine.idle(10)');
      await sleep(Number(args.seconds || 3) * 1000);
      console.log(JSON.stringify(summary(await page.evaluate('window.engine.info()')), null, 2));
    });
  },
  profile: async () => {
    const game = need('game');
    const budget = { gpuMs: Number(args['budget-gpu'] || 12), cpuMs: 4, draws: 2500, triangles: 5e6 };
    if (args.path || args.orbit) return profilePath(game, budget);
    await withPage(gameUrl(game), sizeOf(), async (page) => {
      const t0 = Date.now();
      await readyPage(page);
      await page.evaluate('window.engine.idle(4)', { timeout: 600000 });
      const loadMs = Date.now() - t0;
      await page.evaluate('window.engine.engine.renderer.profiling = true');
      const timed = await page.evaluate('window.engine.timing(true)');
      await sleep(Number(args.seconds || 3) * 1000);
      const gpu = async () => timed ? page.evaluate('window.engine.engine.renderer.stats.gpuMs') : (await page.evaluate('window.engine.frameTimes(40)')).median;
      const measure = async (f) => { await page.evaluate(`window.engine.engine.renderer.skip = new Set(${JSON.stringify(f ? [f] : [])})`); await sleep(timed ? 1200 : 300); return gpu(); };
      const cost = {};
      const act = await page.evaluate('window.engine.rendering()');
      const feats = [act.active.taa && 'taa', act.active.ao && 'ao', act.active.ssr && 'ssr', act.active.contactShadows && 'contactShadows', act.lights.shadowed && 'lightShadows', act.lights.shadowed && 'localShadowFilter', act.active.localContact && 'localContact', 'transparent', act.probes?.count && 'probes', act.views && 'views', act.grass?.length && 'grass', act.decals?.active && 'decals'].filter(Boolean);
      const ml = await page.evaluate('window.engine.info().meshlets?.active || false');
      const gc = await page.evaluate('window.engine.info().gpuCulling?.active || false');
      for (const f of ['shadows', 'shadowFilter', 'reflection', 'water', 'alphaTest', 'maxDistance', 'terrain', 'sky', 'particles', 'bloom', ...feats, 'lod', 'occlusion', 'tiny', ...(act.lights.clustered ? ['clusters'] : []), ...(ml ? ['meshlets'] : []), ...(gc ? ['gpuCulling'] : []), ...(gc && act.active.prepass ? ['hzb'] : [])]) {
        const a = await measure(null), b = await measure(f), c = await measure(null);
        cost[f] = Math.round(((a + c) / 2 - b) * 100) / 100;
      }
      const base = await measure(null);
      const frame = await page.evaluate('window.engine.frameTimes(240)');

      const r = await page.evaluate(`(() => {
        const e = window.engine.engine, s = e.renderer.stats, r2 = (x) => Math.round(x * 100) / 100;
        const passes = Object.fromEntries(Object.entries(s.passes || {}).map(([k, v]) => [k, r2(v)]));
        const top = Object.values(s.byMaterial || {}).sort((a, b) => b.triangles - a.triangles).slice(0, 12);
        return { game: e.gameName, quality: e.renderer.qualityName, resolution: [s.width, s.height], pixels: s.pixels, output: s.output, display: s.display, upscale: s.upscale, fps: Math.round(e.fps), gpuMs: ${timed} ? r2(s.gpuMs) : null, cpuMs: r2(s.cpuMs),
          passes, passSpans: s.passSpans || null, draws: s.draws, triangles: s.triangles, instances: s.instances, lights: e.renderer.lightCount, rendering: window.engine.rendering(), textures: e.textures.done, camera: window.engine.getCamera(), top };
      })()`);
      r.browser = browser(); r.timing = timed ? 'gpu' : 'frame'; r.frameMs = frame;
      if (!timed) r.note = 'no GPU timestamps in this browser: cost is in ms of frame time (vsync caps it near 16.7 ms)';
      const over = [];
      if (!timed && frame.median > 1000 / 55) over.push(`frame ${frame.median} ms > 16.7`);
      if (r.gpuMs > budget.gpuMs) over.push(`GPU ${r.gpuMs} ms > ${budget.gpuMs}`);
      if (r.cpuMs > budget.cpuMs) over.push(`CPU ${r.cpuMs} ms > ${budget.cpuMs}`);
      if (r.draws > budget.draws) over.push(`draws ${r.draws} > ${budget.draws}`);
      if (r.triangles > budget.triangles) over.push(`triangles ${(r.triangles / 1e6).toFixed(2)} M > 5 M`);
      const costly = Object.entries(cost).filter(([k]) => !['lod', 'occlusion', 'tiny', 'clusters', 'meshlets', 'gpuCulling', 'hzb'].includes(k)).sort((a, b) => b[1] - a[1])[0];
      const savings = { lod: -cost.lod, occlusion: -cost.occlusion, tiny: -cost.tiny, ...(cost.clusters !== undefined ? { clusters: -cost.clusters } : {}), ...(cost.meshlets !== undefined ? { meshlets: -cost.meshlets } : {}), ...(cost.gpuCulling !== undefined ? { gpuCulling: -cost.gpuCulling } : {}), ...(cost.hzb !== undefined ? { hzb: -cost.hzb } : {}) }; delete cost.lod; delete cost.occlusion; delete cost.tiny; delete cost.clusters; delete cost.meshlets; delete cost.gpuCulling; delete cost.hzb;
      const { passes, ...rest } = r;
      const out = { ...rest, loadMs, cost, savedByEngine: savings, budget: over.length ? { ok: false, over } : { ok: true },
        hint: costly && costly[1] > 0 ? `biggest cost: ${costly[0]} (${costly[1]} ms of ${r.gpuMs}); see top for what fills it` : undefined, rawPassTimes: passes };
      if (args.out) fs.writeFileSync(outPath(args.out, 'profile.json'), JSON.stringify(out, null, 2));
      console.log(JSON.stringify(out, null, 2));
    }, { mutates: true });
  },
  api: async () => {
    const { TOPICS, describe } = await import('../tools/api/options.js');
    const want = args._[0];
    if (!want) {
      const list = Object.entries(TOPICS).map(([k, t]) => ({ topic: k, entry: t.entry, doc: t.doc }));
      if (args.json) return console.log(JSON.stringify(list, null, 2));
      const w = Math.max(...list.map((x) => x.topic.length));
      return console.log(list.map((x) => `${x.topic.padEnd(w)}  ${x.entry}  (${x.doc})`).join('\n') + '\n\nmotor api <topic> for its settings, motor api <topic>.<key> for one subtree');
    }
    const [topic, ...rest] = String(want).split('.'), sub = rest.join('.'), d = describe(topic);
    if (!d) throw new Error(`unknown topic "${topic}" (topics: ${Object.keys(TOPICS).join(', ')})`);
    const rows = sub ? d.rows.filter((r) => r.key === sub || r.key.startsWith(sub + '.')) : d.rows;
    if (!rows.length) throw new Error(`no setting "${sub}" in ${d.topic} (keys: ${d.rows.filter((r) => !r.key.includes('.')).map((r) => r.key).join(', ')})`);
    if (args.json) return console.log(JSON.stringify({ ...d, rows }, null, 2));
    const cols = ['key', 'type', 'range', 'default', 'what'], w = cols.map((c) => Math.min(c === 'what' ? 200 : 46, Math.max(c.length, ...rows.map((r) => String(r[c]).length))));
    const line = (r) => cols.map((c, i) => String(r[c]).slice(0, w[i]).padEnd(w[i])).join('  ').trimEnd();
    console.log(`${d.entry}  (docs/${d.doc})\n\n` + [line(Object.fromEntries(cols.map((c) => [c, c]))), ...rows.map(line)].join('\n'));
  },
  baseline: async () => {
    const B = await import('./lib/baseline.mjs');
    const log = (m) => console.error(m);
    if (args._[0] === 'diff') {
      const [a, b] = args._.slice(1).map((f) => path.resolve(f));
      if (!a || !b) throw new Error('usage: baseline diff <before.json> <after.json>');
      const cmp = B.compareRuns(JSON.parse(fs.readFileSync(a, 'utf8')), JSON.parse(fs.readFileSync(b, 'utf8')), path.relative(ROOT, a));
      console.log(B.compareMarkdown(cmp));
      return;
    }
    const plan = JSON.parse(fs.readFileSync(path.resolve(ROOT, typeof args.plan === 'string' ? args.plan : 'perf/baseline-plan.json'), 'utf8'));
    const list = (k) => (typeof args[k] === 'string' ? args[k].split(',').map((x) => x.trim()).filter(Boolean) : null);
    if (list('scenes')) plan.scenes = plan.scenes.filter((s) => list('scenes').includes(s.id));
    if (list('qualities')) { plan.qualities = list('qualities'); for (const w of plan.windows) if (w.qualities) w.qualities = w.qualities.filter((q) => plan.qualities.includes(q)); }
    if (list('rt')) { plan.rayTracing = Object.fromEntries(Object.entries(plan.rayTracing).filter(([k]) => list('rt').includes(k))); for (const w of plan.windows) if (w.rayTracing) w.rayTracing = w.rayTracing.filter((r) => r in plan.rayTracing); }
    if (list('windows')) plan.windows = list('windows').map((s) => plan.windows.find((w) => w.size === s) || { size: s });
    if (args.runs) plan.runs = Number(args.runs);
    if (args['max-load']) plan.maxLoad = Number(args['max-load']);
    if (list('load-games')) plan.loadGames = list('load-games');
    if (!plan.scenes.length) throw new Error('no scenes left after --scenes');
    const date = new Date().toISOString().slice(0, 10);
    const out = path.resolve(typeof args.out === 'string' ? args.out : path.join(ROOT, 'perf', `baseline-${date}.json`));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const res = await B.runBaseline(ROOT, plan, { log, out, stills: path.join(ROOT, 'out', 'perf', date) });
    if (args.load !== 'false') for (const g of plan.loadGames || []) {
      try { Object.assign(res.load.build, await B.measureLoads(ROOT, [g], { log, runs: Number(args['load-runs'] || 3) })); }
      catch (err) { res.load.build[g] = { error: String(err.message || err).slice(0, 400) }; log(`load ${g}: ${err.message}`); }
    }
    res.conditions.loadAvgEnd = os.loadavg().map((x) => +x.toFixed(2));
    if (typeof args.merge === 'string') Object.assign(res, B.mergeInto(JSON.parse(fs.readFileSync(path.resolve(args.merge), 'utf8')), res));
    if (typeof args.compare === 'string') res.compare = B.compareRuns(JSON.parse(fs.readFileSync(path.resolve(args.compare), 'utf8')), res, path.relative(ROOT, path.resolve(args.compare)));
    const counts = {}; for (const c of res.cases) counts[c.error ? 'error' : c.bound] = (counts[c.error ? 'error' : c.bound] || 0) + 1;
    const final = { kind: res.kind, version: res.version, summary: { file: path.basename(out, '.json') + '.md', topCosts: B.topCosts(res.cases), bound: counts, totalMinutes: res.totalMinutes, cases: res.cases.length, ...(res.compare ? { compare: res.compare.geomeanPct } : {}) }, conditions: res.conditions, plan: res.plan, load: res.load, cases: res.cases, compare: res.compare,
      runs: res.runs.map(({ passes, cpu, memory, features, rayTracing, pixels, ...r }) => r) };
    fs.writeFileSync(out, JSON.stringify(final, null, 1));
    fs.writeFileSync(out.replace(/\.json$/, '.md'), B.summaryMarkdown(final) + '\n');
    try { fs.rmSync(out + '.partial.json'); } catch {}
    console.log(JSON.stringify({ out: path.relative(process.cwd(), out), summary: path.relative(process.cwd(), out.replace(/\.json$/, '.md')), stills: path.relative(process.cwd(), path.join(ROOT, 'out', 'perf', date)), ...final.summary }, null, 2));
  },
  audit: async () => {
    const asset = typeof args.asset === 'string' ? args.asset : null, file = asset ? assetFile(asset) : null;
    const game = asset ? (args.game && args.game !== true ? args.game : 'sandbox') : need('game');
    const opts = { height: num(args.height) ?? undefined, checks: typeof args.checks === 'string' ? args.checks.split(',') : undefined, spacing: num(args.spacing) ?? undefined, max: num(args.max) ?? undefined, rules: jsonArg(args.rules) ?? undefined, tolerance: jsonArg(args.tolerance) ?? undefined };
    let url;
    if (asset) {
      const q = new URLSearchParams({ game, asset: file ? '/' + path.relative(ROOT, file).split(path.sep).join('/') : asset, params: args.params || '{}', q: args.q || 'medium', keepData: '1', hud: '0' });
      url = '/view.html?' + q;
    } else url = gameUrl(game, { paused: true }) + '&keepData=1';
    await withPage(url, sizeOf(), async (page) => {
      await readyPage(page);
      await page.evaluate('window.viewer?.loaded');
      await page.evaluate('window.engine.idle(2)', { timeout: 600000 });
      const r = await page.evaluate(`window.engine.audit(${JSON.stringify(opts)})`, { timeout: 900000 });
      const res = { ...(asset ? { asset } : { game }), ...r };
      if (args.sheet) {
        const out = outPath(args.sheet === true ? null : args.sheet, `${asset ? path.basename(asset, '.js') : game}-audit.png`);
        const n = Math.min(Number(args.views || 8), r.offenders.length), picks = [], seen = [];
        for (const o of r.offenders) { if (picks.length >= n) break; if (seen.some((p) => Math.hypot(p[0] - o.at[0], p[1] - o.at[1], p[2] - o.at[2]) < 0.3)) continue; seen.push(o.at); picks.push(o); }
        if (picks.length) {
          const png = await page.evaluate(`(async () => {
            const E = window.engine, picks = ${JSON.stringify(picks)}, dist = ${Number(args.dist || 2.5)};
            let k = 0;
            const views = picks.map((o, i) => { const b = o.bounds, c = b ? b.min.map((v, k) => (v + b.max[k]) / 2) : o.at, size = b ? Math.hypot(...b.max.map((v, k) => v - b.min[k])) : 1;
              const a = ['floating', 'size', 'collider'].includes(o.check) && size < 12 ? c : o.at, d = Math.max(1.2, Math.min(dist * 4, ['floating', 'size', 'collider'].includes(o.check) ? size * 1.4 + (o.gap || 0) : dist)), yaw = 0.6 + i * 0.35;
              return { position: [a[0] + Math.sin(yaw) * d * 0.85, a[1] + d * 0.45, a[2] + Math.cos(yaw) * d * 0.85], target: a, label: '#' + (i + 1) + ' ' + o.check + ': ' + String(o.message).slice(0, 96) }; });
            return E.contactSheet(views, { cols: 2, width: 720, height: 440, title: ${JSON.stringify((asset || game) + ' audit')}, annotate: (g, x, y, w, h) => {
              const o = picks[k++], s = E.project(o.at, { width: w, height: h }); if (!s) return;
              g.strokeStyle = '#ff3355'; g.lineWidth = 3; g.beginPath(); g.arc(x + s[0], y + s[1], 18, 0, Math.PI * 2); g.stroke();
              g.beginPath(); g.moveTo(x + s[0] - 26, y + s[1]); g.lineTo(x + s[0] - 10, y + s[1]); g.moveTo(x + s[0] + 10, y + s[1]); g.lineTo(x + s[0] + 26, y + s[1]); g.stroke();
              g.font = '13px system-ui'; const t = (o.name || o.material || o.texture || '') + (o.part ? ' / ' + o.part : '') + (o.into ? ' -> ' + (o.into.name || o.into) : '');
              g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(x + s[0] + 22, y + s[1] - 9, g.measureText(t).width + 10, 19); g.fillStyle = '#fff'; g.fillText(t, x + s[0] + 27, y + s[1] + 5); } });
          })()`, { timeout: 600000 });
          fs.writeFileSync(out, Buffer.from(png.split(',')[1], 'base64'));
          res.sheet = path.relative(process.cwd(), out);
        }
      }
      if (args.out) fs.writeFileSync(outPath(args.out, 'audit.json'), JSON.stringify(res, null, 2));
      console.log(pretty(res));
    });
  },
  eval: async () => {
    const code = args._[0], live = !args.game && browser() === 'chrome' && !args.fresh ? await findSession(ROOT) : null;
    const game = live ? null : need('game');
    if (!code) throw new Error('eval needs a JS expression');
    await withPage(game ? gameUrl(game) : null, live ? null : sizeOf(), async (page) => {
      await readyPage(page);
      if (game) await page.evaluate('window.engine.idle(2)');
      const r = await page.evaluate(`(async () => (${code}))()`, { timeout: Number(args.timeout || 120) * 1000 });
      console.log(typeof r === 'string' ? r : JSON.stringify(r, null, 2));
    }, { mutates: true });
  },
  session: async () => {
    const sub = args._[0] || 'status';
    if (sub === 'serve') return serveSession(ROOT, { port: Number(args.port || 8130), size: args.size || '1280x720', idle: Number(args.idle || 30), game: typeof args.game === 'string' ? args.game : null });
    if (sub === 'start') {
      const s = await startSession(ROOT, { port: Number(args.port || 8130), size: args.size || '1280x720', idle: Number(args.idle || 30), game: typeof args.game === 'string' ? args.game : null });
      return console.log(JSON.stringify({ session: s.already ? 'already running' : 'started', url: s.url, pid: s.pid, port: s.port, page: s.page,
        play: `http://localhost:${s.port}/?game=${typeof args.game === 'string' ? args.game : '<game>'}&telemetry=1`, idleMinutes: s.idleMinutes, stop: 'node cli/motor.mjs session stop' }, null, 2));
    }
    if (sub === 'stop') { const s = await stopSession(ROOT); return console.log(JSON.stringify({ session: s ? 'stopped' : 'none running' }, null, 2)); }
    if (sub === 'status') { const s = await findSession(ROOT); return console.log(JSON.stringify(s ? { session: 'running', ...s } : { session: 'none running' }, null, 2)); }
    if (sub === 'telemetry') {
      const r = await sessionTelemetry(ROOT, { since: Number(args.since || 120) });
      if (!r) throw new Error('no session running: node cli/motor.mjs session start');
      return console.log(pretty(telemetrySummary(r, Number(args.since || 120))));
    }
    throw new Error('usage: motor session start|stop|status|telemetry');
  },
  task: async () => {
    if (args._[0] !== 'new') throw new Error('usage: motor task new --game <g> "<title>"');
    const dir = newTask(ROOT, need('game'), args._.slice(1).join(' ') || args.title || 'untitled');
    console.log(JSON.stringify({ task: path.relative(process.cwd(), dir) }, null, 2));
  },
  anim: async () => {
    const game = args.game && args.game !== true ? args.game : 'sandbox';
    const out = outPath(args.out, `${game}-anim.png`);
    const list = (v) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined);
    const xyz = (v) => (typeof v === 'string' ? v.split(',').map(Number) : undefined);
    const opts = { entity: typeof args.entity === 'string' ? args.entity : undefined, clip: typeof args.clip === 'string' ? args.clip : undefined, seconds: num(args.seconds) || undefined,
      frames: Number(args.frames || 8), fps: Number(args.fps || 60), onion: Number(args.onion ?? 2), views: list(args.views), joints: list(args.joints), feet: list(args.feet),
      cam: xyz(args.cam), look: xyz(args.look), groundSpeed: Number(args['ground-speed'] || 0), contactHeight: Number(args['contact-height'] || 0.03), check: args.check !== 'false',
      rootMotion: args['root-motion'] === undefined ? undefined : args['root-motion'] !== 'false', cell: typeof args.cell === 'string' ? args.cell.split('x').map(Number) : undefined };
    if (opts.cam && !opts.views) opts.views = ['side', 'front', 'top', 'camera'];
    const q = new URLSearchParams({ game, q: args.q || 'medium', hud: '0', timing: '1' });
    if (typeof args.query === 'string') for (const [k, v] of new URLSearchParams(args.query)) q.set(k, v);
    await withPage('/?' + q, { width: 1280, height: 720 }, async (page) => {
      await readyPage(page);
      if (args.before) await page.evaluate(`(async () => { const engine = window.engine.engine, scene = engine.scene; ${args.before} })()`);
      await page.evaluate('window.engine.idle(4)');
      const r = await page.evaluate(`window.engine.animReview(${JSON.stringify(opts)})`, { timeout: 900000 });
      fs.writeFileSync(out, Buffer.from(r.image.split(',')[1], 'base64'));
      fs.writeFileSync(out.replace(/\.png$/i, '') + '.json', JSON.stringify(r.report, null, 1));
      console.log(pretty({ image: path.relative(process.cwd(), out), ...r.report, feet: Object.fromEntries(Object.entries(r.report.feet).map(([k, v]) => [k, { source: v.source, contacts: v.contacts, slideMaxCm: v.slideMaxCm, slideMeanCm: v.slideMeanCm }])), pops: r.report.pops.slice(0, 8) }));
    }, { mutates: true });
  },
  animcheck: async () => {
    const game = need('game'), base = outPath(args.out, `${game}-animcheck.png`).replace(/\.(png|json)$/i, '');
    const list = (v) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined);
    const specFile = path.resolve(ROOT, typeof args.spec === 'string' ? args.spec : `games/${game}/animcheck.js`);
    if (!fs.existsSync(specFile)) throw new Error(`animcheck: no spec at ${path.relative(ROOT, specFile)} (docs/animation.md, Verifying motion)`);
    const specUrl = '/' + path.relative(ROOT, specFile).split(path.sep).join('/');
    const { default: spec } = await import(pathToFileURL(specFile).href + '?t=' + Date.now()).catch((err) => { throw new Error('animcheck: the spec does not load in Node (keep its top-level imports browser-free or lazy): ' + err.message); });
    let thresholds = {};
    if (typeof args.thresholds === 'string') thresholds = args.thresholds.startsWith('@') ? JSON.parse(fs.readFileSync(path.resolve(args.thresholds.slice(1)), 'utf8')) : Object.fromEntries(args.thresholds.split(',').map((kv) => kv.split('=')).map(([k, v]) => [k.trim(), Number(v)]));
    const stages = list(args.stages) || Object.keys(spec.stages || { default: '' });
    const refDir = path.resolve(ROOT, spec.refs || `games/${game}/animcheck/refs`), refImages = {};
    if (fs.existsSync(refDir)) for (const d of fs.readdirSync(refDir)) {
      const dir = path.join(refDir, d); if (!fs.statSync(dir).isDirectory()) continue;
      const files = fs.readdirSync(dir).filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f)).sort();
      refImages[d] = files.map((f, i) => { const m = /^(0?\.\d+|1(\.0+)?|0)(?=[^\d]|$)/.exec(f); return { name: f, url: '/' + path.relative(ROOT, path.join(dir, f)).split(path.sep).join('/'), phase: m ? Number(m[1]) : i / files.length }; });
    }
    const report = { game, spec: path.relative(ROOT, specFile), stages: [], pass: true, failures: 0, sheets: [] };
    for (const stage of stages) {
      const q = new URLSearchParams({ game, q: args.q || 'medium', hud: '0', timing: '1', keepData: '1' });
      for (const [k, v] of new URLSearchParams((spec.stages || {})[stage] || '')) q.set(k, v);
      const opts = { spec: specUrl, stage, entity: typeof args.entity === 'string' ? args.entity : undefined, actions: list(args.actions)?.filter((a) => !spec.actions?.[a]?.stages || spec.actions[a].stages.includes(stage)),
        rates: list(args.rates)?.map(Number), checks: list(args.checks), thresholds: { ...(spec.thresholds || {}), ...thresholds }, sheet: !args['no-sheet'], refImages, trace: list(args.trace), traceEvery: Number(args['trace-every'] || 1), maxShots: Number(args['max-shots'] || 20), shotsPerAction: Number(args['shots-per-action'] || 4) };
      if (opts.actions && !opts.actions.length) continue;
      const t0 = Date.now();
      await withPage('/?' + q, { width: 1280, height: 720 }, async (page) => {
        await readyPage(page);
        await page.evaluate('window.engine.idle(4)', { timeout: 900000 });
        const r = await page.evaluate(`window.engine.animCheck(${JSON.stringify(opts)})`, { timeout: 3600000 });
        for (const [k, data] of Object.entries(r.sheets || {})) { const f = `${base}-${stage}-${k}.png`; fs.writeFileSync(f, Buffer.from(data.split(',')[1], 'base64')); report.sheets.push(path.relative(process.cwd(), f)); }
        delete r.sheets;
        r.seconds = Math.round((Date.now() - t0) / 1000);
        report.stages.push(r);
        report.failures += r.failures; if (!r.pass) report.pass = false;
      }, { mutates: true });
    }
    fs.writeFileSync(base + '.json', JSON.stringify(report, null, 1));
    const lines = [];
    for (const st of report.stages) for (const a of st.actions) {
      if (a.error) { lines.push(`${st.stage}/${a.action}: ERROR ${a.error.split('\n')[0]}`); continue; }
      lines.push(`${st.stage}/${a.action}: ${a.pass ? 'PASS' : 'FAIL'} ${a.issues.length} issues ${JSON.stringify(a.counts)}`);
      for (const x of a.issues.slice(0, Number(args.top || 5))) lines.push(`   ${x.t}s ${x.check}: ${x.msg}`);
    }
    console.log(lines.join('\n'));
    console.log(pretty({ pass: report.pass, failures: report.failures, json: path.relative(process.cwd(), base + '.json'), sheets: report.sheets }));
    if (!report.pass) process.exitCode = 1;
  },
  audio: async () => audioCommand(ROOT, args),
  record: async () => recordCommand(ROOT, args, { withPage, readyPage, need, jsonArg, rawPage }),
  'context-hook': async () => contextHook(),
};

async function scenePieces() {
  const game = need('game'), o = { match: typeof args.match === 'string' ? args.match : null, max: Number(args.max || 24), minSize: Number(args['min-size'] || 0) };
  let r;
  await withPage(gameUrl(game), sizeOf(), async (page) => {
    await readyPage(page);
    await page.evaluate('window.engine.idle(2)', { timeout: 600000 });
    r = await page.evaluate(`window.engine.pieces(${JSON.stringify(o)})`);
  });
  if (!r.pieces.length) throw new Error(`no named assets placed in ${game}${o.match ? ' matching ' + o.match : ''}` + (r.inline.length ? ` (built inline, not viewable by name: ${r.inline.join(', ')})` : ''));
  args.asset = r.pieces.map((p) => p.name).join(',');
  args.params = JSON.stringify(r.pieces.map((p) => p.params));
  if (args.figure === undefined) args.figure = '1.8';
  if (!args.out) args.out = path.join(ROOT, 'out', `${game}-pieces.png`);
  console.error(`pieces of ${game}: ${r.pieces.length}${r.more ? ` (${r.more} more: --max, --match)` : ''}${r.inline.length ? `; built inline, left out: ${r.inline.join(', ')}` : ''}`);
  return { listed: r.pieces.map((p) => ({ asset: p.name, params: p.params, placed: p.count, size: p.size, triangles: p.triangles })), more: r.more, inline: r.inline };
}
async function profilePath(game, budget) {
  const given = args.path ? jsonArg(args.path) : null, last = given ? Math.max(0, ...given.map((k) => k.t ?? 0)) : 0;
  const seconds = Number(args.seconds) || last || 10;
  let keys;
  if (given) keys = given.map((k, i, all) => ({ ...k, t: k.t ?? (all.length > 1 ? (i * seconds) / (all.length - 1) : 0) }));
  else { const plan = cameraPlan(args, seconds, jsonArg), n = Math.max(2, Math.ceil(seconds / 0.1)); keys = Array.from({ length: n + 1 }, (_, i) => ({ t: (i * seconds) / n, ...plan.at((i * seconds) / n) })); }
  const opts = { keys, laps: Number(args.laps || 1), hitchMs: args.hitch ? Number(args.hitch) : null };
  await withPage(gameUrl(game), sizeOf(), async (page) => {
    const t0 = Date.now();
    await readyPage(page);
    if (!args.cold) await page.evaluate('window.engine.idle(4)', { timeout: 600000 });
    const loadMs = Date.now() - t0;
    await page.evaluate('window.engine.timing(true)');
    const r = await page.evaluate(`window.engine.profilePath(${JSON.stringify(opts)})`, { timeout: (seconds * opts.laps + 120) * 1000 });
    const head = await page.evaluate('(() => { const e = window.engine.engine, s = e.renderer.stats; return { game: e.gameName, quality: e.renderer.qualityName, resolution: [s.width, s.height], draws: s.draws, triangles: s.triangles }; })()');
    const over = [];
    if (r.gpuMs && r.gpuMs.p95 > budget.gpuMs) over.push(`GPU p95 ${r.gpuMs.p95} ms > ${budget.gpuMs}`);
    if (r.frameMs.p99 > 1000 / 30) over.push(`frame p99 ${r.frameMs.p99} ms > 33.3`);
    if (r.hitchCount) over.push(`${r.hitchCount} hitches over ${r.hitchMs} ms`);
    const worst = Object.entries(r.causes).sort((a, b) => b[1].ms - a[1].ms)[0];
    const out = { ...head, browser: browser(), loadMs, path: { keys: keys.length, seconds, laps: opts.laps, cold: !!args.cold }, ...r, budget: over.length ? { ok: false, over } : { ok: true },
      hint: worst ? `most hitch time: ${worst[0]} (${worst[1].count} hitches, ${worst[1].ms} ms); the worst is at ${JSON.stringify(r.hitches[0].at)}, t ${r.hitches[0].t} s` : undefined };
    if (args.out) fs.writeFileSync(outPath(args.out, 'profile-path.json'), JSON.stringify(out, null, 2));
    console.log(JSON.stringify(out, null, 2));
  }, { mutates: true });
}
async function sweepShot(game) {
  const out = outPath(args.out, `${game}-sweep.png`), list = (v) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : null);
  const cams = typeof args.cams === 'string' && !args.cams.startsWith('auto') ? jsonArg(args.cams) : 'auto', count = typeof args.cams === 'string' && args.cams.startsWith('auto:') ? Number(args.cams.slice(5)) : Number(args.count || 6);
  const [w, h] = typeof args.cell === 'string' ? args.cell.split('x').map(Number) : [480, 270];
  const opts = { cams, count, hours: list(args.hours)?.map(Number) || null, qualities: list(args.qualities), width: w, height: h, labels: !!args.labels, light: lightArg() };
  await withPage(gameUrl(game, { paused: true }), sizeOf(), async (page) => {
    await readyPage(page);
    if (args.env) await page.evaluate(`window.engine.setEnv(${args.env})`);
    if (args.before) await page.evaluate(`(async () => { const engine = window.engine.engine, scene = engine.scene; ${args.before} })()`);
    await page.evaluate('window.engine.idle(4)', { timeout: 600000 });
    const r = await page.evaluate(`window.engine.sweep(${JSON.stringify(opts)})`, { timeout: 1800000 });
    fs.writeFileSync(out, Buffer.from(r.image.split(',')[1], 'base64'));
    const light = r.light ? { light: r.light.map((x) => `${x.camera} | ${x.hour} h | ${x.quality}: ${x.line}`), lightStats: writeLight(out, r.light) } : {};
    console.log(pretty({ image: path.relative(process.cwd(), out), ...light, cameras: r.cameras, hours: r.hours, qualities: r.qualities }));
  }, { mutates: true });
}

function lightArg() { return args.light === 'false' ? false : typeof args.light === 'string' ? JSON.parse(args.light) : true; }
function writeLight(image, stats) { const f = image.replace(/\.png$/i, '') + '.light.json'; fs.writeFileSync(f, JSON.stringify(stats, null, 1)); return path.relative(process.cwd(), f); }
function pretty(o) { return JSON.stringify(o, null, 2).replace(/\[\s+([-\d.e,\s]+?)\s+\]/g, (m, inner) => '[' + inner.split(/,\s*/).join(', ') + ']'); }
function parseArgs(list) {
  const o = { _: [] };
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a.startsWith('--')) { const k = a.slice(2); const v = list[i + 1] && !list[i + 1].startsWith('--') ? list[++i] : true; o[k] = v; }
    else o._.push(a);
  }
  return o;
}
function assetFile(a) {
  if (!a.includes('/') || /\.(glb|gltf)$/i.test(a)) return null;
  for (const f of [a, a + '.js']) { const p = path.resolve(ROOT, f); if (/\.js$/.test(p) && fs.existsSync(p) && fs.statSync(p).isFile()) return p; }
  return null;
}
function num(v) { return v === undefined || v === true ? null : Number(v); }
function viewsArg(v) {
  if (!v || v === true) return null;
  if (v.startsWith('@')) return JSON.parse(fs.readFileSync(path.resolve(v.slice(1)), 'utf8'));
  if (v.trim().startsWith('[')) return JSON.parse(v);
  return v.split(',').map((x) => x.trim()).filter(Boolean);
}
function refArg(v) {
  const r = jsonArg(v);
  if (!r) return null;
  return [].concat(r).map((x) => {
    if (!x.image) throw new Error('--reference needs an image');
    const f = path.resolve(x.image), rel = path.relative(ROOT, f);
    if (/^https?:|^\//.test(x.image) && !fs.existsSync(f)) return x;
    if (rel.startsWith('..')) throw new Error(`reference image ${x.image} must be inside the repository`);
    return { ...x, image: '/' + rel.split(path.sep).join('/') };
  });
}
function jsonArg(v) {
  if (!v || v === true) return null;
  return JSON.parse(v.startsWith('@') ? fs.readFileSync(path.resolve(v.slice(1)), 'utf8') : v);
}
function figureArg(v) {
  if (!v) return null;
  if (v === true) return { height: 1.8 };
  if (/^[\d.]+$/.test(v)) return { height: Number(v) };
  return JSON.parse(v);
}
function need(k) { if (!args[k] || args[k] === true) throw new Error(`missing --${k}`); return args[k]; }
function listGames() { try { return fs.readdirSync(path.join(ROOT, 'games')).filter((d) => fs.existsSync(path.join(ROOT, 'games', d, 'game.js'))); } catch { return []; } }
function outPath(p, def) { const f = path.resolve(p || path.join(ROOT, 'out', def)); fs.mkdirSync(path.dirname(f), { recursive: true }); return f; }
function sizeOf() { const [w, h] = (args.window || args.size || '1280x720').split('x').map(Number); return { width: w, height: h, dpr: Number(args.dpr) > 0 ? Number(args.dpr) : 1 }; }
function browser() { return args.browser === 'safari' ? 'safari' : 'chrome'; }
function gameUrl(game, { paused = false } = {}) {
  const q = new URLSearchParams({ game, q: args.q || 'high', hud: '0', timing: '1' });
  if (paused) q.set('paused', '1');
  if (args.debug) q.set('debug', args.debug);
  if (browser() === 'safari') { q.set('capture', '1'); if (!args.size) q.set('size', '1280x720'); }
  if (args.cam) q.set('cam', args.cam);
  if (args.look) q.set('look', args.look);
  if (args.time) q.set('time', args.time);
  if (args.size) q.set('size', args.size);
  if (typeof args.query === 'string') for (const [k, v] of new URLSearchParams(args.query)) q.set(k, v);
  return '/?' + q;
}
function ptArgs(dflt) {
  const den = args.raw ? false : args.denoise === undefined || args.denoise === true ? true : args.denoise === 'false' || Number(args.denoise) === 0 ? false : Number(args.denoise);
  return { samples: Number(args.pathtrace) > 1 ? Number(args.pathtrace) : dflt, bounces: Number(args.bounces || 8), split: Number(args.split || 0), clamp: Number(args.clamp || 0), denoise: den };
}
function summary(i) { const { env, ...rest } = i; return { ...rest, time: env?.time }; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readyPage(page) {
  const t0 = Date.now();
  for (let i = 0; i < 1200; i++) {
    const s = await page.evaluate('({ ready: !!window.engine?.ready, error: window.engine?.error || window.viewerError || null })');
    if (s.error) throw new Error('page error: ' + s.error + '\n' + page.logs.slice(-15).join('\n'));
    if (s.ready) return { loadMs: Date.now() - t0 };
    await sleep(100);
  }
  throw new Error('page never became ready\n' + page.logs.slice(-15).join('\n'));
}
async function withPage(url, size, fn, { mutates = false, session = true } = {}) {
  const live = session && browser() === 'chrome' && !args.fresh ? await findSession(ROOT) : null;
  if (live) {
    const page = remotePage(live, size);
    page.mutates = mutates;
    try {
      const nav = await page.navigate(url);
      console.error(`session ${live.url}: ${nav.reused ? 'reused the open page (' + nav.reason + ')' : 'loaded the page (' + nav.reason + ', ' + nav.loadMs + ' ms)'}`);
      const before = await page.evaluate('window.engine && window.engine.issues ? window.engine.issues() : null').catch(() => null);
      await fn(page);
      await checkIssues(page, before);
    } finally { await page.close(); }
    return;
  }
  if (!url) throw new Error('no session running: give --game');
  const { server, url: base } = await startServer(ROOT);
  const page = browser() === 'safari' ? await launchSafari(size) : await launch(size);
  try {
    await page.navigate(base + url);
    await fn(page);
    await checkIssues(page, null);
  } finally {
    await page.close();
    server.closeAllConnections?.(); server.close();
  }
}
async function rawPage(routes, url) {
  const { server, url: base } = await startServer(ROOT, 0, { routes });
  const page = await launch({ width: 960, height: 540 }), close = page.close;
  page.close = async () => { await close(); server.closeAllConnections?.(); server.close(); };
  await page.navigate(base + url);
  return page;
}
async function checkIssues(page, before) {
  await page.flushLogs?.();
  let engineIssues = null;
  try { engineIssues = await page.evaluate('window.engine && window.engine.issues ? window.engine.issues() : null', { timeout: 10000 }); } catch {}
  if (engineIssues && before) { engineIssues.warnings = engineIssues.warnings.slice(before.warnings.length); engineIssues.errors = engineIssues.errors.slice(before.errors.length); }
  if (engineIssues?.warnings.length) console.error('engine warnings:\n' + engineIssues.warnings.slice(0, 20).join('\n'));
  if (engineIssues?.errors.length) { console.error('engine errors:\n' + engineIssues.errors.slice(0, 20).join('\n')); process.exitCode = 1; }
  const errors = page.logs.filter((l) => /^\[(error|exception|assert)\]/i.test(l));
  if (errors.length) { console.error('console errors:\n' + errors.slice(0, 20).join('\n')); process.exitCode = 1; }
}
function telemetrySummary(r, since) {
  const out = { seconds: since, clients: r.clients.map((c) => ({ id: c.id, game: c.game, browser: /Firefox/.test(c.userAgent) ? 'firefox' : /Edg/.test(c.userAgent) ? 'edge' : /Chrome/.test(c.userAgent) ? 'chrome' : /Safari/.test(c.userAgent) ? 'safari' : c.userAgent, lastSeen: Math.round((Date.now() - c.last) / 1000) + ' s ago' })) };
  for (const c of r.clients) {
    const rs = r.reports.filter((x) => x.id === c.id);
    if (!rs.length) continue;
    const frames = rs.reduce((n, x) => n + x.frames, 0), w = (k) => +(rs.reduce((s, x) => s + (x.frameMs[k] || 0) * x.frames, 0) / Math.max(1, frames)).toFixed(2);
    const hitches = rs.flatMap((x) => x.hitches), causes = {};
    for (const h of hitches) for (const k of Object.keys(h.causes)) causes[k] = (causes[k] || 0) + 1;
    const last = rs[rs.length - 1];
    out[c.id] = { game: c.game, frames, frameMs: { median: w('median'), p95: w('p95'), p99: w('p99'), max: Math.max(...rs.map((x) => x.frameMs.max || 0)) }, hitches: hitches.length, hitchCauses: causes,
      worst: hitches.sort((a, b) => b.ms - a.ms).slice(0, 12), gpuMs: last.gpuMs, cpuMs: last.cpuMs, draws: last.draws, triangles: last.triangles, quality: last.quality, resolution: last.resolution, camera: last.camera, hidden: last.hidden };
  }
  return out;
}

try {
  const fn = commands[cmd || 'help'];
  if (!fn) { console.error(`unknown command "${cmd}"\n`); console.log(HELP); process.exit(1); }
  await fn();
} catch (e) {
  console.error('error: ' + (e.message || e));
  process.exitCode = 1;
}
if (cmd !== 'serve' && !(cmd === 'session' && args._[0] === 'serve')) setTimeout(() => process.exit(process.exitCode || 0), 50);
