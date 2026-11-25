export const issues = { warnings: [], errors: [] };
const seen = new Set();

export function warn(msg) {
  if (seen.has(msg)) return;
  seen.add(msg); issues.warnings.push(msg);
  if (issues.warnings.length > 200) issues.warnings.shift();
  console.warn('[motor] ' + msg);
}
export function reportError(msg) {
  if (seen.has('E' + msg)) return;
  seen.add('E' + msg); issues.errors.push(msg);
  if (issues.errors.length > 200) issues.errors.shift();
  console.error('[motor] ' + msg);
}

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

export const MATERIAL_SCHEMA = {
  ...keys('name', 'texture', 'layers', 'layerScales', 'color', 'roughness', 'metallic', 'normalScale', 'scale', 'triplanar', 'alphaTest',
    'doubleSided', 'translucency', 'wind', 'emissive', 'emissiveStrength', 'maxDistance', 'castShadow', 'reflect', 'textureSize', 'lod', 'meshlets', 'params', 'maps',
    'variation', 'variationScale', 'antiTiling', 'mapping', 'detail', 'parallax', 'bake', 'albedoMap', 'normalMap', 'ormMap', 'emissiveMap', 'opacity', 'transmission', 'ior', 'thickness', 'compress', 'magnify', 'vertexColor'),
  ...keys('specular', 'sheen', 'sheenColor', 'sheenRoughness', 'translucencyColor', 'decals', 'ground'),
  shader: keys('vertex', 'surface', 'color', 'functions'),
};
export const ENV_SCHEMA = {
  ...keys('time', 'day', 'north', 'maxElevation', 'haze', 'clouds', 'cloudSpeed', 'groundAlbedo', 'sunIntensity', 'exposure', 'bloom', 'bloomThreshold', 'bloomRadius',
    'saturation', 'contrast', 'warmth', 'vignette', 'drawDistance', 'background', 'nightVision', 'toe', 'dynamicResolution', 'targetFps', 'minResolution'),
  sun: keys('elevation', 'azimuth'),
  sunDisk: keys('size', 'edge', 'intensity'),
  atmosphere: keys('planetRadius', 'height', 'rayleigh', 'rayleighHeight', 'mie', 'mieHeight', 'mieAnisotropy', 'mieExtinction', 'absorption', 'absorptionHeight', 'absorptionWidth'),
  directional: true,
  autoExposure: keys('enabled', 'min', 'max', 'key', 'compensation', 'speedUp', 'speedDown', 'metering', 'low', 'high', 'meter', 'highlights', 'highlightPercentile'),
  fog: keys('density', 'heightFalloff', 'height', 'max', 'color'),
  cloud: keys('height', 'scale', 'opacity', 'skyLight', 'color', 'silver', 'thickness', 'pattern'),
  wind: keys('direction', 'strength', 'gust'),
  sky: keys('ambient', 'reflections', 'intensity'),
};
export const RENDER_SCHEMA = { antialias: true, fogCulling: true, volumetric: true, taa: keys('feedback', 'sharpness'), ao: keys('intensity', 'radius', 'thickness'), ssr: keys('intensity', 'maxDistance', 'thickness'), contactShadows: keys('length', 'thickness', 'lights'), shadows: keys('samples', 'blockers', 'softness', 'minRadius', 'split', 'distance', 'cache'), localShadows: keys('samples', 'blockers', 'minRadius', 'maxRadius', 'search'), textures: keys('compress', 'budgetMB'), rayTracing: keys('shadows', 'ao', 'reflections', 'gi', 'lights', 'refraction', 'coloredShadows', 'translucency', 'scale', 'history'), pathTrace: keys('samples', 'bounces', 'clamp', 'denoise', 'emissive', 'sky'), gi: keys('rays', 'probes', 'hysteresis', 'distance', 'sharpness', 'lights', 'bounce', 'relocate', 'classify', 'change', 'settle', 'camera'), resolution: keys('scale', 'pixels', 'frameMs', 'min', 'max', 'upscale', 'sharpness') };
export const PERFORMANCE_SCHEMA = keys('target', 'auto', 'watch', 'cap', 'pacing', 'key', 'headroom', 'rayTracing', 'minQuality', 'maxQuality', 'minResolution', 'force', 'hitchMs');
export const PROBE_SCHEMA = keys('position', 'center', 'size', 'min', 'max', 'blend', 'intensity');
export const GI_VOLUME_SCHEMA = keys('position', 'center', 'size', 'min', 'max', 'spacing', 'counts', 'blend', 'intensity', 'bias', 'update', 'iterations', 'enabled', 'name');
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
export const NAVMESH_SCHEMA = { ...keys('name', 'cellSize', 'cellHeight', 'tileSize', 'bounds', 'areas', 'areaOf', 'include', 'mask', 'kinematic', 'bodies', 'maxError', 'maxEdge', 'minRegion', 'regionSize', 'detailSpacing', 'detailError', 'workers', 'budget', 'carveInterval', 'auto', 'debug'), agent: keys('radius', 'height', 'maxSlope', 'stepHeight'), around: keys('radius', 'hysteresis', 'focus') };
export const COPY_SCHEMA = keys('position', 'rotation', 'scale', 'removed');
export const LIGHT_SCHEMA = keys('position', 'type', 'color', 'intensity', 'range', 'direction', 'angle', 'softness', 'flicker', 'offset', 'enabled', 'name', 'shadow', 'shadowBias', 'radius', 'contactShadow');
