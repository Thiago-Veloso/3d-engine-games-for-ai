// Strict validation of authoring options and the engine's issue log. Unknown keys (usually typos) are warned once with
// the closest known name; warnings and errors (WebGPU validation, shader compilation) are kept for window.engine.info()
// so agents and the CLI see them without reading the console.
export const issues = { warnings: [], errors: [] };
const seen = new Set();

/** Logs a warning once (console + issues.warnings). */
export function warn(msg) {
  if (seen.has(msg)) return;
  seen.add(msg); issues.warnings.push(msg);
  if (issues.warnings.length > 200) issues.warnings.shift();
  console.warn('[motor] ' + msg);
}
/** Logs an engine error once (console + issues.errors): WebGPU validation, shader compilation. */
export function reportError(msg) {
  if (seen.has('E' + msg)) return;
  seen.add('E' + msg); issues.errors.push(msg);
  if (issues.errors.length > 200) issues.errors.shift();
  console.error('[motor] ' + msg);
}

/**
 * Warns about keys of `obj` that are not in `schema`. schema: { key: true | nestedSchema }; a nested schema checks the
 * value when it is a plain object. Keys starting with '_' are engine-private and allowed. `where` names the object.
 */
export function checkKeys(obj, schema, where) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
  for (const k of Object.keys(obj)) {
    if (k.startsWith('_')) continue;
    const s = schema[k];
    if (s === undefined) { warn(`unknown key "${k}" in ${where}${hint(k, Object.keys(schema))}: it is ignored`); continue; }
    if (s !== true && obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k])) checkKeys(obj[k], s, `${where}.${k}`);
  }
}
const keys = (...names) => Object.fromEntries(names.map((n) => [n, true]));

function hint(k, known) {
  let best = null, bd = Infinity;
  for (const c of known) { const d = distance(k.toLowerCase(), c.toLowerCase()); if (d < bd) { bd = d; best = c; } }
  return best && bd <= Math.max(2, Math.floor(k.length / 3)) ? ` (did you mean "${best}"?)` : '';
}
function distance(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length];
}

// ---------------- schemas (keep in step with docs/scene.md and docs/assets.md) ----------------
export const MATERIAL_SCHEMA = {
  ...keys('name', 'texture', 'layers', 'layerScales', 'color', 'roughness', 'metallic', 'normalScale', 'scale', 'triplanar', 'alphaTest',
    'doubleSided', 'translucency', 'wind', 'emissive', 'emissiveStrength', 'maxDistance', 'castShadow', 'reflect', 'textureSize', 'lod', 'meshlets', 'params', 'maps',
    'variation', 'variationScale', 'antiTiling', 'mapping', 'detail', 'parallax', 'bake', 'albedoMap', 'normalMap', 'ormMap', 'emissiveMap', 'opacity', 'transmission', 'ior', 'thickness'),
  ...keys('specular', 'sheen', 'sheenColor', 'sheenRoughness', 'translucencyColor', 'decals', 'ground'), // foliage and surface shading, decal receiving
  shader: keys('vertex', 'surface', 'color', 'functions'),
};
export const ENV_SCHEMA = {
  ...keys('time', 'day', 'north', 'maxElevation', 'haze', 'clouds', 'cloudSpeed', 'groundAlbedo', 'sunIntensity', 'exposure', 'bloom', 'bloomThreshold',
    'saturation', 'contrast', 'warmth', 'vignette', 'drawDistance', 'background', 'dynamicResolution', 'targetFps', 'minResolution'),
  sun: keys('elevation', 'azimuth'),
  sunDisk: keys('size', 'edge', 'intensity'),
  atmosphere: keys('planetRadius', 'height', 'rayleigh', 'rayleighHeight', 'mie', 'mieHeight', 'mieAnisotropy', 'mieExtinction', 'absorption', 'absorptionHeight', 'absorptionWidth'),
  directional: true, // [{ direction | elevation + azimuth, color, intensity, atmosphere, shadow, disk, enabled }] (docs/scene.md)
  autoExposure: keys('enabled', 'min', 'max', 'compensation', 'speedUp', 'speedDown', 'metering', 'centerWeight', 'low', 'high'),
  fog: keys('density', 'heightFalloff', 'height', 'max', 'color'),
  cloud: keys('height', 'scale', 'opacity', 'skyLight', 'color', 'silver'),
  wind: keys('direction', 'strength', 'gust'),
  sky: keys('ambient', 'reflections', 'intensity'),
};
export const RENDER_SCHEMA = { antialias: true, taa: keys('feedback', 'sharpness'), ao: keys('intensity', 'radius'), ssr: keys('intensity', 'maxDistance', 'thickness'), textures: keys('compress', 'budgetMB') };
export const PROBE_SCHEMA = keys('position', 'center', 'size', 'min', 'max', 'blend', 'intensity');
export const GRASS_SCHEMA = {
  ...keys('radius', 'density', 'near', 'tile', 'minWidthPx', 'widen', 'nearBucket', 'fadeStart', 'seed', 'kinds', 'masks', 'wgsl', 'castShadow', 'shadowCascades', 'benders', 'enabled'),
  clump: keys('size', 'follow', 'lean', 'heightVariation'), wind: keys('strength', 'scale', 'speed', 'flutter'), bend: keys('strength'),
  tint: keys('distance', 'start', 'strength', 'rootShade'), wgsl: keys('density', 'blade', 'functions'),
};
export const GRASS_KIND_SCHEMA = keys('weight', 'height', 'width', 'bend', 'lean', 'base', 'tip', 'translucency', 'roughness', 'specular', 'sheen');
export const IMPOSTOR_SCHEMA = keys('distance', 'fade', 'frames', 'size', 'hemisphere', 'roughness', 'translucency', 'translucencyColor', 'specular');
export const DECAL_SCHEMA = keys('position', 'rotation', 'size', 'texture', 'color', 'opacity', 'albedo', 'normal', 'roughness', 'metallic', 'occlusion', 'angleFade', 'edgeFade', 'order');
export const ADD_SCHEMA = keys('position', 'rotation', 'scale', 'static', 'name', 'collider', 'body', 'region');
export const INSTANCES_SCHEMA = keys('collider', 'name', 'region', 'cell');
export const COPY_SCHEMA = keys('position', 'rotation', 'scale', 'removed');
export const LIGHT_SCHEMA = keys('position', 'type', 'color', 'intensity', 'range', 'direction', 'angle', 'softness', 'flicker', 'offset', 'enabled', 'name', 'shadow', 'shadowBias');
