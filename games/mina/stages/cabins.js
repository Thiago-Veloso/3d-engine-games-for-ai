import { placeCabin } from '../world/cabin-site.js';

export const CABIN_SHEET = { spacing: 9.5 };

export async function cabins(scene) {
  for (let stage = 0; stage < 5; stage++) await placeCabin(scene, { position: [(stage - 2) * CABIN_SHEET.spacing, 0, 0], stage, seed: 1 });
}
