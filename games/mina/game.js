import { setupStage } from './stage.js';

export async function setup(scene, kit) {
  const query = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
  const hero = query?.get('hero'), miner = query?.get('miner');
  const mocap = query?.get('mocap');
  if (mocap) { const m = await import('./stages/mocap.js'); return mocap === 'play' ? m.mocapPlay(scene, kit, query) : m.mocapStage(scene, kit, mocap, query); }
  if (hero) return (await import('./stages/hero.js')).heroStage(scene, kit, hero);
  if (miner) return (await import('./stages/character.js')).characterStage(scene, kit, miner);
  await setupStage(scene, kit);
  if (!query?.get('q')) scene.engine.renderer.setQuality('low');
  if (query?.get('hud') !== '1') scene.debugHud(false);
  if (!query?.get('stage')) await (await import('./play/walk.js')).walkClearing(scene, kit);
}
