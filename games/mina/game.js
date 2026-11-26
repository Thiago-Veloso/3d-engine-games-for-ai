import { setupStage } from './stage.js';

export async function setup(scene, kit) {
  const hero = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('hero') : null;
  if (hero) return (await import('./stages/character.js')).characterStage(scene, kit, hero);
  await setupStage(scene, kit);
}
