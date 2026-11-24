// Lake2 lighting: late golden hour over the lake (low warm sun from the west-south-west, cool shadows, light haze), TAA and
// ambient occlusion. The cabin's interior light comes from its lantern and stove (their assets) and the interior's ambient
// volume and probe (level/world.js). Tuning lives here.
export const LIGHT = {
  env: {
    time: 16.6, north: -25, maxElevation: 58, clouds: 0.35, cloudSpeed: 3, haze: 1.35,
    fog: { density: 0.0055, heightFalloff: 0.045, height: 0 },
    wind: { direction: 40, strength: 0.25, gust: 0.5 },
    sky: { ambient: 1.25, reflections: 1 }, groundAlbedo: 0.2,
    exposure: 1.3, bloom: 0.06, bloomThreshold: 1.3, warmth: 0.45, saturation: 1.02, contrast: 1.04, vignette: 0.12,
  },
  rendering: { antialias: 'taa', taa: { feedback: 0.9, sharpness: 0.2 }, ao: { intensity: 1, radius: 0.9 } },
};

export function addLighting(scene) {
  scene.environment(LIGHT.env);
  scene.rendering(LIGHT.rendering);
}
