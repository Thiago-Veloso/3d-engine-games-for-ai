# Import: models, images, compressed textures, sound files

Files a game brings from outside (made in Blender, bought, scanned, recorded) live in `games/<g>/media/`. Paths in the calls below are relative to the game folder (`'media/hero.glb'`) or absolute (`'/games/<g>/media/hero.glb'`). The public server mode (`motor serve --public <g>`) serves everything under `media/`; keep a model's `.bin` and textures there too. All of it in one scene: `games/sandbox/import-test.js`; the test files come from `node cli/make-test-media.mjs` (writes `games/sandbox/media/`).

## Models: glTF 2.0 and GLB

```js
const hero = await scene.asset('media/hero.glb');                                   // whole default scene, one part per material
scene.add(hero, { position: [4, 0, -2], rotation: [0, 90, 0] });
const door = await scene.asset('media/house.glb', { node: 'Door', collider: true }); // one node's subtree, with a box collider
const tiny = await scene.asset('media/prop.gltf', { scale: 0.01, lod: false });     // a file in centimeters
```

`scene.asset(name)` with a `.glb` or `.gltf` name imports the file instead of running an asset builder; the result is an ordinary asset (`add`, `instances`, `setAsset`, `motor view` all work) and carries the parsed file as `asset.model`. Params (cached per name + params):

| Param | Meaning |
|---|---|
| `scene` | Index of the glTF scene (default: the file's default scene). |
| `node` | Index or name: only that node and its children (in model space). |
| `merge` | `true` (default): primitives that share a material become one part (fewest draws). `false`: one part per primitive. |
| `scale`, `position`, `rotation` | Applied to the whole model (number or `[x, y, z]`; rotation in degrees). |
| `lod` | `false` turns off the automatic levels of detail; an object passes options (assets.md, Levels of detail). Imported meshes, skinned ones included, simplify like built ones: seams, borders, joints and weights kept. |
| `meshlets` | `true`: the model's opaque meshes are culled per cluster on the GPU (rendering.md, Meshlets). |
| `collider` | `true`: a box around the model; or any collider spec (assets.md). Default: none. |
| `skeleton` | `false`: bake skins and animated nodes in their rest pose (a static model). Default: a skeletal asset when the file has skins or animations. |

glTF and the engine share conventions (meters, +Y up, front faces counter-clockwise, front of a model toward +Z), so nothing is converted. Node transforms are baked into the meshes.

**Skins and animations.** A file with a skin, or with animations, becomes a skeletal asset (animation.md, Skeletal animation): `asset.skeleton` holds every skin joint and every animated node with their ancestors (names from the nodes, duplicates get `#1`, `#2`), in the file's rest pose; `asset.clips` holds the file's animations (translation, rotation and scale tracks; LINEAR, STEP, CUBICSPLINE). Skinned primitives keep their bind-space vertices (the skinned mesh node's own transform is ignored, as the spec says); meshes under animated nodes become rigid single-joint skins, so node animations play too; everything else is baked like a static model. Place it with `scene.add` and drive it with `scene.skeleton(id)`. Param `skeleton: false` imports the rest pose as a static model instead (scenery that happens to carry an animation). Morph target weights are not applied yet; up to 4 joints per vertex (`JOINTS_0`/`WEIGHTS_0`).

What is read: every primitive (triangles, strips and fans; points and lines are skipped with a warning; missing normals become flat normals as the spec says); accessors interleaved, sparse, normalized or quantized (`KHR_mesh_quantization`); `POSITION`, `NORMAL`, `TANGENT`, `TEXCOORD_0`, `TEXCOORD_1` (into the `uv2` attribute), `COLOR_0` (multiplies the albedo), `JOINTS_0` and `WEIGHTS_0` (the `joints` and `weights` attributes); embedded (GLB buffer view, data URI) and external images; `KHR_texture_transform` (baked into the uvs), `KHR_materials_emissive_strength`, `KHR_materials_unlit` (base color becomes emission), `EXT_texture_webp`, `KHR_lights_punctual` and cameras (as data). A file that **requires** anything else (Draco, meshopt, Basis textures) is refused with the extension's name: export without it. Material mapping:

| glTF | Engine material |
|---|---|
| `baseColorFactor` / `baseColorTexture` | `color` (linear factor converted to sRGB hex) / `albedoMap` |
| `metallicRoughnessTexture` + `occlusionTexture` | `ormMap`: used as it is when one texture packs all three and the factors are 1, otherwise composed on the GPU with the factors baked in (`kit.orm`) |
| `roughnessFactor`, `metallicFactor` | `roughness`, `metallic` (when there is no texture) |
| `normalTexture` (+ `scale`) | `normalMap`, `normalScale`; tangents from the file, or MikkTSpace tangents computed from the uvs (as glTF asks; mirrored seams split vertices) |
| `emissiveFactor` / `emissiveTexture` / strength | `emissive` / `emissiveMap` / `emissiveStrength` |
| `alphaMode` MASK + `alphaCutoff` | `alphaTest` (cutoff divided by the base color alpha) |
| `alphaMode` BLEND | `alphaTest: 0.5` with a warning, until sorted transparency exists |
| `doubleSided` | `doubleSided` |

Not mapped yet (warned): textures on `TEXCOORD_1` are sampled with `TEXCOORD_0`; sampler wrap and filter modes (the engine repeats and filters linearly); morph targets are parsed (`primitive.targets`) but not applied.

### The parsed model

`asset.model` (or `await kit.gltf('media/x.glb')` inside an asset builder; parsed once per file) has:

| Field | Content |
|---|---|
| `nodes[i]` | `{ name, parent, children, mesh, skin, camera, light, translation, rotation (quaternion), scale, local, world }` (matrices: column-major Float32Array(16)) |
| `meshes[i].primitives[j]` | `{ data, material, targets }`: `data` is engine mesh data (`vertices` interleaved like `Mesh.toData()`, `indices`, `attributes`, `stride`, `bounds`) in the mesh's own space |
| `materials[i]` | `{ name, spec (the engine material spec), alphaMode, alphaCutoff, doubleSided, unlit }` |
| `skins[i]` | `{ name, joints (node indices), inverseBindMatrices (Float32Array, 16 per joint), skeleton }` |
| `animations[i]` | `{ name, duration, channels: [{ node, path ('translation' \| 'rotation' \| 'scale' \| 'weights'), interpolation ('LINEAR' \| 'STEP' \| 'CUBICSPLINE'), times, values, stride }] }` |
| `lights`, `cameras` | Data at their nodes' world positions (glTF units: candela for point and spot lights; place engine lights with `scene.light` in the game's own scale) |
| `scenes`, `scene` | The scene list and the default scene |
| `parts({ scene, node, merge, transform })` | Parts for `scene.build` (`{ data, material }`) in the rest pose, e.g. to combine an imported mesh with procedural parts in a builder |
| `rig({ scene, node, merge, transform })` | `{ parts, skeleton, clips }` for a skeletal builder (null when nothing is skinned or animated): return them from a builder, with more parts or clips of your own |
| `summary()` | Counts for logs (what `motor view` prints) |

`kit.sampleChannel(channel, t, out)` gives a channel's value at time `t` (seconds; clamped at the ends; rotations interpolate spherically, cubic splines use the file's tangents). An asset part may be mesh data instead of a kit mesh: `{ data, material }`.

## Images in materials

Any material slot takes image files; procedural recipes (`texture: kit.tex(...)`) and images mix freely (an image slot replaces that output of the recipe):

```js
material: {
  name: 'brick wall',
  albedoMap: kit.image('media/brick_albedo.jpg'),                        // sRGB color, alpha for alphaTest
  normalMap: kit.image('media/brick_normal.png'),                        // OpenGL / glTF normal map (green up)
  ormMap: kit.orm({ ao: 'media/brick_ao.png', roughness: 'media/brick_rough.png' }),  // packed on the GPU
  emissiveMap: kit.image('media/brick_glow.png'), emissive: '#ffffff',   // emissive color x map
  maps: [kit.image('media/dirt_mask.png')],                              // custom shader slot userTex0 (linear unless srgb: true)
}
```

| Slot | Content |
|---|---|
| `albedoMap` | Base color (sRGB), alpha used by `alphaTest`. Multiplied by `color` and the vertex color. |
| `normalMap` | Tangent-space normal map. `kit.image(path, { y: 'down' })` for DirectX-style maps (green pointing down the image); default `'up'` (OpenGL, glTF, most texture libraries). Two-channel maps (BC5) get their z rebuilt. |
| `ormMap` | R ambient occlusion, G roughness, B metallic (the glTF packing). Multiplied by `roughness`; `metallic` is added, so keep it 0 with a metallic map. |
| `emissiveMap` | Multiplies `emissive` x `emissiveStrength` (so set `emissive`, e.g. `'#ffffff'`). |
| `maps[i]` | Custom shader slots `userTex0..3` (assets.md, Custom material shaders): image refs or recipe refs. |

`kit.image(path, { fallback, y, channel, srgb })`: PNG, JPEG, WebP, AVIF, GIF (anything the browser decodes with `createImageBitmap`) or KTX2 (below). Images are decoded off the main thread, uploaded once per file and use, and get mip levels rendered on the GPU in the right space (color filtered in linear light, normals renormalized, cutout alpha kept from thinning at distance). Each image is capped to the quality's `imageSize` on its longest side (low 1024, medium 2048, high 4096, ultra 8192) or to the material's `textureSize`. Non-square and non-power-of-two images are fine. Uvs as authored: `scale` stays 1 for uv-mapped meshes (it divides the uvs).

`kit.orm({ ao, roughness, metallic, aoStrength, roughnessFactor, metallicFactor })` packs separate maps into one: each source is a path (read from its red channel: grayscale files) or `kit.image(path, { channel: 'g' })`. A missing source counts as 1 times its factor (missing metallic: `metallicFactor`, default 0).

## Compressed textures: KTX2

`kit.image('media/rock.ktx2', { fallback: 'media/rock.jpg' })` uploads the file's own mip levels in their GPU format, which stays compressed in video memory (4 to 8 times less than RGBA8 and faster to sample):

| Formats | Device feature | Where |
|---|---|---|
| BC1-BC7 | `texture-compression-bc` | desktop GPUs (Windows, Linux, Mac: Chrome, Edge, Firefox, Safari) |
| ASTC (all block sizes) | `texture-compression-astc` | phones and tablets, Apple GPUs |
| ETC2 / EAC | `texture-compression-etc2` | phones, Apple GPUs |
| RGBA8 (sRGB or linear) | always | uncompressed; mips are generated when the file has only one level |

`motor doctor` lists the compressed formats of the machine (`compressedTextures`). The slot decides the color encoding: a file stored linear used as albedo is viewed as sRGB (and the reverse) when the format has both variants. Supercompression: none or zlib. Basis Universal (UASTC/ETC1S) and Zstandard need a transcoder the engine does not ship (no dependencies): export BC7 + ASTC files, or give a `fallback`. When the device lacks the format, or the file cannot be read, the engine warns once with the reason and uses the `fallback` image; without one the slot keeps its default (white albedo, flat normal). Ship BC for desktop and a fallback (or an ASTC file chosen by the game for mobile) until a game needs more.

## Sound files

```js
await scene.audio.load('rain', 'media/rain.ogg', { loop: true });   // decoded once (no click needed)
await scene.audio.load('door', 'media/door.wav', { level: { peak: 0.8 } });
scene.sound('rain', { volume: 0.5 });                                 // then like any recipe (scene.md, Sound)
scene.audio.play('door', { position: [x, 1, z] });
```

`scene.audio.load(name, path, { loop, level, loopStart, loopEnd, stream })` fetches and decodes with `decodeAudioData` (WAV, MP3, AAC/M4A and FLAC everywhere; Ogg Vorbis and Opus in Chrome, Edge, Firefox and recent Safari: use M4A or MP3 when Safari matters). `level` normalizes like a recipe (`{ peak }` or `{ rms }`); default as recorded. Await it before the first `play` of a one-shot. `audioInspect(name)` reports the decoded file's levels. `loopStart`/`loopEnd` (seconds; a WAV's own `smpl` loop is read when they are not given) loop a region after an intro; `stream: true` (or `scene.audio.stream(name, path, opts)`) does not decode at all and plays long recordings while they download (scene.md, Variation, loop points and streaming).

## Checking an import

- `motor view --game <g> --asset media/x.glb [--params '{"node":"Door"}']`: contact sheet with triangles, parts, materials and the model summary (nodes, skins, animations).
- `window.engine.models()`: every imported model's summary (or its error); `window.engine.images()`: every image texture (url, source, size, GPU format, mip levels, bytes, load ms, `fallbackFor`).
- `shot --debug normals` and `--debug uv` show whether normal maps and uvs came in right; the engine's warnings name what was ignored.
