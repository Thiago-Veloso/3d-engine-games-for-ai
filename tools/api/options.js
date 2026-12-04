import * as V from '../../engine/core/validate.js';
import { FEATURE_DEFAULTS, AA_MODES } from '../../engine/render/screen.js';
import { GI_DEFAULTS } from '../../engine/render/irradiance.js';
import { DECAL_DEFAULTS } from '../../engine/render/decals.js';
import { CLOUD_DEFAULTS } from '../../engine/render/sky.js';
import { GRASS_DEFAULTS } from '../../engine/render/grass.js';
import { IMPOSTOR_DEFAULTS } from '../../engine/render/impostors.js';
import { VOLUMETRIC_KEYS } from '../../engine/render/volumetric.js';

const keys = (...n) => Object.fromEntries(n.map((k) => [k, true]));
const N = 'number', B = 'boolean', S = 'string', C = "color '#rrggbb'", V3 = '[x, y, z]';

export const TOPICS = {
  environment: {
    entry: 'scene.environment(env, { replace })', doc: 'scene.md, Environment', schema: V.ENV_SCHEMA,
    defaults: { time: 15, clouds: 0.45, fog: { density: 0.0025, heightFalloff: 0.05, height: 0, max: 0.92 }, cloud: CLOUD_DEFAULTS, wind: { direction: 60, strength: 0.25, gust: 0.4 }, sky: { ambient: 1.5, reflections: 1, intensity: 1 },
      north: 0, maxElevation: 62, haze: 1, cloudSpeed: 4, groundAlbedo: 0.22, sunIntensity: 1, bloom: 0.06, bloomThreshold: 1.2, bloomRadius: 0.6, saturation: 1, contrast: 1, warmth: 0, vignette: 0, toe: 0.45, drawDistance: 3000, day: 1,
      atmosphere: { planetRadius: 6360e3, height: 100e3, rayleighHeight: 8000, mieHeight: 1200, mieAnisotropy: 0.76, mieExtinction: 1.1, absorptionHeight: 25000, absorptionWidth: 15000 } },
    keys: {
      time: [N, '0..24', null, 'hour of day; moves the sun along its path'], day: [N, '1..', null, 'day number, for envKeyframes over several days'], north: [N, 'degrees', null, 'rotates the sun path'],
      maxElevation: [N, '0..90 degrees', null, 'sun height at noon'], haze: [N, '0..4', null, 'Mie scattering: 1 clear, 2 hazy'], clouds: [N, '0..1', null, 'cloud cover'], cloudSpeed: [N, 'm/s', null, 'cloud drift'],
      groundAlbedo: [N, '0..1', null, 'bounce light from the ground into the sky light'], sunIntensity: [N, '0..', null, 'sun strength multiplier'], exposure: [N, '0..', 'auto', 'a fixed exposure; unset: auto exposure'],
      bloom: [N, '0..1', null, 'bloom strength'], bloomThreshold: [N, '0..', null, 'brightness where bloom starts'], bloomRadius: [N, '0..1', null, 'how much each wider bloom level adds'],
      saturation: [N, '0..2', null, 'grading'], contrast: [N, '0..2', null, 'grading: power about mid grey'], warmth: [N, '-1..1', null, 'grading: blue to orange'], vignette: [N, '0..1', null, 'darkened corners'],
      drawDistance: [N, 'm', null, 'far plane when the camera sets none'], background: [C, null, 'none', 'a flat clear color instead of the sky'], nightVision: [N, '0..1', 1, "the eye at night, in the tone map; 0 off"],
      toe: [N, '0..1', null, 'tone map slope above black (0 plain ACES)'], dynamicResolution: [B, null, false, 'resolution follows targetFps'], targetFps: [N, 'fps', null, 'for dynamicResolution'], minResolution: [N, '0..1', null, 'lowest scale for dynamicResolution'],
      sun: ['object', null, 'from time', '{ elevation, azimuth } in degrees: places the sun directly'], 'sun.elevation': [N, '-90..90', null, 'degrees above the horizon'], 'sun.azimuth': [N, '0..360', 180, 'degrees'],
      sunDisk: ['object', null, null, 'the visible sun disk'], 'sunDisk.size': [N, 'degrees', null, 'apparent size; also the softness of sun shadows'], 'sunDisk.edge': [N, '0..1', null, 'edge softness'], 'sunDisk.intensity': [N, '0..', null, 'disk brightness'],
      atmosphere: ['object', null, "Earth's air", "any planet's air"], 'atmosphere.rayleigh': ['number | [r, g, b]', 'per m', '[5.8e-6, 13.5e-6, 33.1e-6]', 'air scattering (blue sky)'], 'atmosphere.mie': ['number | [r, g, b]', 'per m', '21e-6', 'aerosol scattering (haze)'],
      'atmosphere.absorption': ['number | [r, g, b]', 'per m', '[2e-6, 1.881e-6, 0.085e-6]', 'ozone absorption'],
      directional: ['array', 'up to 3', 'none', 'extra directional lights (moons, second suns): [{ direction | elevation, azimuth, color, intensity, shadow }]'],
      autoExposure: ['object | false', null, 'on', 'histogram exposure that keeps night dark'], fog: ['object', null, null, 'height fog and aerial perspective'], 'fog.density': [N, '0..', null, 'fog per meter at fog.height'],
      'fog.heightFalloff': [N, '0..', null, 'how fast fog thins with height'], 'fog.height': [N, 'm', null, 'height of the densest fog'], 'fog.max': [N, '0..1', null, 'the most the fog covers; above 254/255 it hides fully and culls'], 'fog.color': [C, null, 'from the sky', 'fog color'],
      cloud: ['object', null, null, 'the cloud layer'], 'cloud.height': [N, 'm', null, 'layer height'], 'cloud.scale': [N, '1/m', null, 'pattern size'], 'cloud.opacity': [N, '0..1', null, 'how much light clouds block'], 'cloud.skyLight': [N, '0..1', null, 'sky light under full cover'],
      'cloud.color': ['[r, g, b]', '0..1', null, 'cloud tint'], 'cloud.silver': [N, '0..1', null, 'silver lining'], 'cloud.thickness': [N, '0..', null, 'how dark clouds get'], 'cloud.pattern': [N, null, null, 'pattern variant'],
      wind: ['object', null, null, 'wind for foliage, grass and particles'], 'wind.direction': [N, 'degrees', null, 'where it blows to'], 'wind.strength': [N, '0..1', null, 'how hard'], 'wind.gust': [N, '0..1', null, 'how much it varies'],
      sky: ['object', null, null, 'light from the sky'], 'sky.ambient': [N, '0..', null, 'diffuse sky light'], 'sky.reflections': [N, '0..', null, 'sky in reflections'], 'sky.intensity': [N, '0..', null, 'sky brightness'],
    },
  },
  rendering: {
    entry: 'scene.rendering(opts)', doc: 'rendering.md', schema: V.RENDER_SCHEMA, defaults: { ...FEATURE_DEFAULTS, gi: GI_DEFAULTS },
    keys: {
      antialias: [S, AA_MODES.join(' | '), null, 'msaa: edges, no ghosting; taa: shading and foliage, softer'], fogCulling: [B, null, null, 'skip what fog hides fully'], resolution: ['number | { pixels } | { frameMs, min, max, upscale }', null, 'quality density', 'render resolution and upscaling'],
      taa: ['object', null, null, 'temporal antialiasing'], 'taa.feedback': [N, '0..1', null, 'history weight'], 'taa.sharpness': [N, '0..1', null, 'sharpening after resolve'],
      ao: ['boolean | object', null, null, 'GTAO ambient occlusion'], 'ao.intensity': [N, '0..', 1, null], 'ao.radius': [N, 'm', 1, null], 'ao.thickness': [N, 'm', 0.1, null],
      ssr: ['boolean | object', null, null, 'screen-space reflections'], 'ssr.intensity': [N, '0..', 1, null], 'ssr.maxDistance': [N, 'm', 40, null], 'ssr.thickness': [N, 'm', 0.35, null],
      contactShadows: ['boolean | object', null, null, 'screen-space contact shadows'], 'contactShadows.length': [N, 'm', 0.3, null], 'contactShadows.thickness': [N, 'm', 0.02, null], 'contactShadows.lights': [B, null, false, 'also for shadowed local lights'],
      shadows: ['object', null, null, 'sun shadow cascades'], 'shadows.samples': [N, 'taps', 'by quality', 'filter taps'], 'shadows.blockers': [N, 'taps', 'by quality', 'blocker search taps'], 'shadows.softness': [N, '0..', null, 'penumbra from the sun size'],
      'shadows.minRadius': [N, 'texels', null, 'smallest penumbra'], 'shadows.split': [N, '0..1', null, 'cascade split: logarithmic weight'], 'shadows.distance': [N, 'm', 'by quality', 'shadow distance'], 'shadows.cache': [B, null, false, 'keep cascades when nothing moved'],
      localShadows: ['object', null, null, 'shadows of local lights'], 'localShadows.samples': [N, 'taps', 'by quality', null], 'localShadows.blockers': [N, 'taps', 'by quality', null], 'localShadows.minRadius': [N, 'texels', null, null], 'localShadows.maxRadius': [N, 'texels', null, null], 'localShadows.search': [N, null, null, null],
      textures: ['object', null, null, 'texture memory'], 'textures.compress': [B, null, false, 'BC compression on the GPU'], 'textures.budgetMB': [N, 'MB', '384 / 1024 / 1536 / 3072 by quality', 'halves sets past the budget'],
      rayTracing: ['boolean | object', null, false, 'software ray tracing: shadows, ao, reflections, gi (each true, false or options)'], 'rayTracing.shadows': ['boolean | { rays, softness, distance }', null, '{ distance: 10000 }', null], 'rayTracing.ao': ['boolean | { rays, radius, intensity }', null, '{ radius: 1, intensity: 1 }', null],
      'rayTracing.reflections': ['boolean | { roughness, intensity, distance, history }', null, '{ roughness: 0.5, intensity: 1, distance: 1000, history: 32 }', null], 'rayTracing.gi': ['boolean | { rays, scale, intensity, bounce, lights, distance, history, clamp }', null, '{ rays: 1, intensity: 1, bounce: 1, lights: 2, distance: 200, history: 64 }', null],
      'rayTracing.scale': [N, '0..1', '0.5 low/medium, 0.75 high, 1 ultra', 'trace resolution'], 'rayTracing.history': [N, 'frames', 24, 'frames accumulated'],
      gi: ['boolean | object', null, null, 'irradiance volumes (DDGI) and camera cascades'],
    },
  },
  material: {
    entry: 'material spec of a part (assets.md)', doc: 'assets.md, Materials', schema: V.MATERIAL_SCHEMA, defaults: { roughness: 1, metallic: 0, normalScale: 1, scale: 1, opacity: 1, emissiveStrength: 1 },
    keys: {
      name: [S, null, null, 'shown by tools'], texture: ['kit.tex(...) set', null, null, 'GPU texture recipe'], color: [C, null, '#ffffff', 'base color (tints the texture)'], roughness: [N, '0..1', null, null], metallic: [N, '0..1', null, null],
      normalScale: [N, '0..', null, 'normal map strength'], scale: [N, 'm per tile', null, 'texture size in the world'], triplanar: [B, null, false, 'project by position, no uvs'], alphaTest: [N, '0..1', 0, 'cut below this alpha'],
      doubleSided: [B, null, false, null], translucency: [N, '0..1', 0, 'light through thin sheets'], wind: [N, '0..', 0, 'sway by vertex alpha'], emissive: [C, null, 'none', 'emitted color'], emissiveStrength: [N, '0..', null, null],
      maxDistance: [N, 'm', 'none', 'fade out past this distance'], castShadow: [B, null, true, null], reflect: [B, null, true, 'drawn in planar reflections'], lod: ['boolean | object', null, true, 'automatic levels of detail'], meshlets: [B, null, false, 'GPU cluster culling'],
      opacity: [N, '0..1', null, 'transparency (sorted)'], transmission: [N, '0..1', 0, 'glass and liquids'], ior: [N, '1..3', 1.5, 'index of refraction'], thickness: [N, 'm', null, 'refraction depth'], compress: [B, null, 'rendering.textures.compress', null],
      layers: ['array', 'up to 8', null, 'layered material coats'], params: ['array', '16 numbers', null, 'custom shader params'], maps: ['object', '4 maps', null, 'extra textures for custom shaders'], shader: ['object', null, null, 'WGSL hooks: vertex, surface, color, functions'],
    },
  },
  light: {
    entry: 'scene.light(opts)', doc: 'rendering.md, Local lights', schema: V.LIGHT_SCHEMA, defaults: { position: [0, 2, 0], type: 'point', intensity: 3, range: 8, color: '#ffd9a0', angle: 45, softness: 0.3 },
    keys: {
      position: [V3, null, null, null], type: [S, 'point | spot', null, null], color: [C, null, null, null], intensity: [N, '0..', null, null], range: [N, 'm', null, 'reach'], direction: [V3, null, null, 'spot direction'], angle: [N, 'degrees', null, 'spot cone'],
      softness: [N, '0..1', null, 'spot edge'], flicker: ['number | object', null, 'none', 'flame-like flicker'], offset: [V3, null, null, 'from the entity it follows'], enabled: [B, null, true, null], name: [S, null, 'light', null],
      shadow: [B, null, false, 'atlas shadow'], shadowBias: [N, null, null, null], radius: [N, 'm', 0.05, 'light size: shadow softness'], contactShadow: [B, null, false, 'screen-space contact shadow'],
    },
  },
  add: {
    entry: 'scene.add(asset, opts)', doc: 'scene.md, scene API', schema: V.ADD_SCHEMA, defaults: { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, static: true, collider: true },
    keys: { position: [V3, null, null, null], rotation: ['[x, y, z] degrees | quaternion', null, null, null], scale: ['number | [x, y, z]', null, null, null], static: [B, null, null, 'false: the copy moves (skinned assets always move)'], name: [S, null, 'asset name', null], collider: [B, null, null, "place the asset's colliders"], body: ['string | object', null, 'none', 'physics body'], region: [S, null, 'none', 'batch apart (streaming)'] },
  },
  instances: { entry: 'scene.instances(asset, list, opts)', doc: 'scene.md, Scatter', schema: V.INSTANCES_SCHEMA, keys: { collider: [B, null, true, null], name: [S, null, null, null], region: [S, null, null, null], cell: [N, 'm', 24, 'batching cell size'] } },
  copy: { entry: 'each entry of scene.instances list, updateInstance', doc: 'scene.md, Changing the world', schema: V.COPY_SCHEMA, keys: { position: [V3, null, null, null], rotation: ['[x, y, z] degrees | quaternion', null, null, null], scale: ['number | [x, y, z]', null, 1, null], removed: [B, null, false, 'hidden'] } },
  decal: {
    entry: 'scene.decal(opts)', doc: 'rendering.md, Decals', schema: V.DECAL_SCHEMA, defaults: DECAL_DEFAULTS,
    keys: { position: [V3, null, null, null], rotation: ['[x, y, z] degrees', null, null, null], size: [V3, 'm', null, 'projection box'], texture: ['kit.tex(...) set', null, null, null], color: [C, null, null, null], opacity: [N, '0..1', null, null], albedo: [N, '0..1', null, 'how much it replaces color'], normal: [N, '0..1', null, null], roughness: [N, '0..1', null, null], metallic: [N, '0..1', null, null], occlusion: [N, '0..1', null, null], angleFade: [N, '0..1', null, 'fade on surfaces turned away'], edgeFade: [N, '0..1', null, 'fade at the box edges'], order: [N, null, null, 'draw order'] },
  },
  impostor: { entry: 'scene.impostor(asset, opts)', doc: 'rendering.md, Impostors', schema: V.IMPOSTOR_SCHEMA, defaults: IMPOSTOR_DEFAULTS, keys: { distance: [N, 'm', null, 'switch distance'], fade: [N, '0..1', null, 'crossfade share'], frames: [N, 'per side', null, 'octahedral frames'], size: [N, 'px', null, 'atlas size'], hemisphere: [B, null, null, 'upper views only'] } },
  grass: { entry: 'scene.grass(opts)', doc: 'rendering.md, Grass', schema: V.GRASS_SCHEMA, defaults: GRASS_DEFAULTS, keys: { radius: [N, 'm', null, 'blades around the camera'], density: [N, 'per m2', null, null], kinds: ['array', null, null, 'blade kinds (topic grassKind)'], benders: ['array', null, null, 'things that bend the grass'] } },
  grassKind: { entry: 'each scene.grass kinds entry', doc: 'rendering.md, Grass', schema: V.GRASS_KIND_SCHEMA, defaults: GRASS_DEFAULTS.kinds?.[0], keys: { height: [N, 'm', null, null], width: [N, 'm', null, null], base: [C, null, null, 'root color'], tip: [C, null, null, 'tip color'] } },
  probe: { entry: 'scene.reflectionProbe(opts)', doc: 'rendering.md, Reflections', schema: V.PROBE_SCHEMA, keys: { position: [V3, null, null, 'capture point'], center: [V3, null, null, 'box center'], size: [V3, 'm', null, 'parallax box'], blend: [N, 'm', null, 'edge blend'], intensity: [N, '0..', 1, null] } },
  giVolume: { entry: 'scene.irradianceVolume(opts)', doc: 'rendering.md, Irradiance volumes', schema: V.GI_VOLUME_SCHEMA, keys: { center: [V3, null, null, null], size: [V3, 'm', null, null], spacing: [N, 'm', null, 'probe spacing'], update: [S, "'once' | 'always'", null, null], intensity: [N, '0..', 1, null] } },
  navmesh: { entry: 'scene.navmesh(opts)', doc: 'navigation.md', schema: V.NAVMESH_SCHEMA, keys: { cellSize: [N, 'm', null, null], cellHeight: [N, 'm', null, null], 'agent.radius': [N, 'm', null, null], 'agent.height': [N, 'm', null, null], 'agent.maxSlope': [N, 'degrees', null, null], 'agent.stepHeight': [N, 'm', null, null] } },
  volumetric: { entry: 'scene.volumetric(opts)', doc: 'rendering.md, Volumetric fog and light', schema: keys(...VOLUMETRIC_KEYS), defaults: { enabled: true, density: 0.02, heightFalloff: 0, height: 0, anisotropy: 0.5, albedo: '#ffffff', ambient: 1, sun: 1, lights: 1, distance: 96, near: 0.4, temporal: 0.9 },
    keys: { density: [N, 'per m', null, null], heightFalloff: [N, '0..', null, null], height: [N, 'm', null, null], anisotropy: [N, '-1..1', null, 'forward scattering'], albedo: [C, null, null, null], ambient: [N, '0..', null, 'sky light in the medium'], sun: [N, '0..', null, null], lights: [N, '0..', null, 'local lights in the medium'], distance: [N, 'm', null, 'froxel range'], near: [N, 'm', null, null], temporal: [N, '0..1', null, 'history weight'], shader: [S, 'WGSL', null, 'density hook'], params: ['array', null, null, 'hook params'] } },
  outline: {
    entry: 'scene.outline(opts) -> group: add, remove, clear, has, set, dispose', doc: 'rendering.md, Selection outlines', schema: keys('color', 'width', 'hidden', 'fill', 'enabled', 'entities'), defaults: { color: '#ffcc33', width: 2, hidden: 0, fill: 0, enabled: true },
    keys: { color: ["'#rrggbb' | '#rrggbbaa' | [r, g, b, a]", 'display sRGB', null, 'drawn exactly, after tone mapping'], width: [N, 'CSS px', null, null], hidden: [N, '0..1', null, 'opacity where the object is behind something'], fill: [N, '0..1', null, 'tint over the object'], enabled: [B, null, null, null], entities: ['array of entity | [entity, copy]', null, '[]', 'replaces the list'] },
  },
  gpuAnimation: {
    entry: 'scene.gpuAnimation(asset, opts) -> add, play, speed, state, remove', doc: 'animation.md, Crowds on the GPU', schema: keys('clips', 'fps', 'inPlace', 'rootJoint', 'name'), defaults: { fps: 30, inPlace: true },
    keys: { clips: ['array of names or Clips', null, 'every clip of the asset', 'what is baked'], fps: [N, '1..120', null, 'bake rate'], inPlace: [B, null, null, "take out the root's horizontal travel"], rootJoint: [S, null, 'first joint with a translation track', null], name: [S, null, 'asset name', null] },
  },
  performance: {
    entry: 'scene.performance(opts) -> tune, stats, scores, predicted, cut, on, spread; scene.settings -> list, get, set, values, on, persist, save, load, reset, measure', doc: 'rendering.md, Player settings, auto-tune and frame pacing', schema: V.PERFORMANCE_SCHEMA,
    defaults: { target: 60, auto: false, watch: false, cap: false, pacing: 'even', headroom: 0.2, rayTracing: true, minQuality: 'low', maxQuality: 'ultra', minResolution: 0.75, force: false },
    keys: { target: [N, 'fps', null, 'frame rate to hold (30, 60...)'], auto: [B, null, null, 'measure this machine and pick settings at first run'], watch: [B, null, null, 'step down and back up during play'], cap: ["boolean | fps", null, null, 'cap the frame rate (true: at the target)'], pacing: [S, "'even' | 'free'", null, 'even: frame dt in whole vsync intervals'], key: [S, null, 'none', 'localStorage key for settings and the tune result'], headroom: [N, '0..0.5', null, 'share of the frame kept free'], rayTracing: ['boolean | array of effects', null, null, 'effects the tuner may turn on'], minQuality: [S, 'level', null, null], maxQuality: [S, 'level', null, null], minResolution: [N, '0.25..1', null, 'lowest dynamic render scale, used only after every other setting is at its lowest'], force: [B, null, null, 'tune even when a stored result matches'], hitchMs: [N, 'ms', '1.4 x frame budget', 'frame interval counted as a hitch'] },
  },
  toScreen: {
    entry: 'scene.toScreen(pointOrEntity, opts)', doc: 'scene.md, World to screen', schema: keys('offset', 'local', 'camera', 'margin'), defaults: { local: false },
    keys: { offset: [V3, 'm', 'none', 'added to the point'], local: [B, null, null, "offset in the entity's own space"], camera: ['Camera', null, 'the main camera', null], margin: [N, 'CSS px', 'none', 'adds edge: the point clamped inside the screen'] },
  },
};

function at(obj, path) { let o = obj; for (const k of path) { if (o == null || typeof o !== 'object') return undefined; o = o[k]; } return o; }

export const ALIASES = { env: 'environment', render: 'rendering', renderer: 'rendering', materials: 'material', lights: 'light', crowd: 'gpuAnimation', outlines: 'outline', screen: 'toScreen', gi: 'giVolume', reflectionProbe: 'probe', irradianceVolume: 'giVolume' };

export function describe(topic) {
  topic = Object.keys(TOPICS).find((k) => k.toLowerCase() === String(topic).toLowerCase()) || ALIASES[topic] || topic;
  const T = TOPICS[topic];
  if (!T) return null;
  const rows = [];
  const walk = (schema, path) => {
    for (const [k, sub] of Object.entries(schema)) {
      const p = [...path, k], name = p.join('.'), a = T.keys[name] || [];
      const own = a[2] !== null && a[2] !== undefined, def = own ? a[2] : at(T.defaults || {}, p);
      rows.push({ key: name, type: a[0] || (sub !== true ? 'object' : ''), range: a[1] || '', default: def === undefined ? '' : own ? String(def) : JSON.stringify(def), what: a[3] || '' });
      if (sub !== true) walk(sub, p);
    }
  };
  walk(T.schema, []);
  return { topic, entry: T.entry, doc: T.doc, rows };
}
