import { makeHeight, HALF } from './land.js';

const solid = (kit, color, rough = 0.85, noise = 0.12) => kit.tex('solid', { color, rough, noise });

export async function setup(scene, kit) {
  scene.environment({ time: 15.5, clouds: 0.35, haze: 1.3, fog: { density: 0.00035, heightFalloff: 0.0025, height: 0 }, drawDistance: 6000 });
  const height = makeHeight(kit.noise);
  const terrainMat = { name: 'land', layers: [solid(kit, '#55703a'), solid(kit, '#7a6648'), solid(kit, '#77736d', 0.75, 0.25), solid(kit, '#e8ecef', 0.5, 0.05)], layerScales: [4, 3, 6, 5], variation: [0.85, 1.1], variationScale: 140 };
  const tree = await scene.build((p, k) => {
    const trunk = k.cylinder(0.22, 4, { segments: 7 }).translate(0, 2, 0);
    const crown = k.cone(2.2, 5.5, { segments: 9 }).translate(0, 6, 0).merge(k.cone(1.6, 4, { segments: 9 }).translate(0, 8.2, 0));
    return { parts: [{ mesh: trunk, material: { name: 'bark', color: '#5b4632', roughness: 0.9 } }, { mesh: crown, material: { name: 'needles', color: '#2f5a2c', roughness: 0.8 } }],
      collider: { type: 'cylinder', radius: 0.3, height: 6 } };
  });
  const rock = await scene.build((p, k) => ({ mesh: k.icosphere(1.2, 2).scale(1.4, 0.8, 1.1), material: { name: 'stone', color: '#7d7a74', roughness: 0.8 }, collider: { type: 'box', size: [2.6, 1.2, 2.2] } }));
  const rockData = kit.icosphere(1.2, 2).scale(1.4, 0.8, 1.1).toData();
  const cellRock = (ctx, seed) => {
    const t = ((seed >>> 0) % 997) / 997, c = (a, b) => Math.round(a + (b - a) * t).toString(16).padStart(2, '0');
    const material = { name: 'stone ' + ctx.cell.key, color: '#' + c(0x74, 0x8c) + c(0x72, 0x7e) + c(0x6e, 0x6a), roughness: 0.8, lod: false, textureSize: 128,
      texture: kit.tex('solid', { color: '#ffffff', rough: 0.85, noise: 0.3 }, { seed: (seed >>> 0) % 100000 }) };
    return ctx.mesh({ parts: [{ data: rockData, material }], collider: { type: 'box', size: [2.6, 1.2, 2.2] }, name: 'rock ' + ctx.cell.key });
  };
  const stream = scene.stream({
    name: 'land', cellSize: 256, levels: [384, 1280, 3072], hysteresis: 128, builds: 4,
    bounds: { min: [-HALF, -HALF], max: [HALF, HALF] }, heightAt: height,
    build: { module: new URL('./cells.js', import.meta.url).href, export: 'buildCell' },
    load(cell, data, ctx) {
      ctx.terrain(data.tile, terrainMat);
      if (data.trees.length) ctx.instances(tree, data.trees, { collider: cell.level === 0, cell: cell.level ? 128 : 64, name: 'trees' });
      if (data.rocks.length) ctx.instances(cellRock(ctx, data.seed), data.rocks, { cell: 64, name: 'rocks' });
    },
  });
  scene.engine.bigworld = { stream, height, tree, rock };
  scene.camera({ position: [0, height(0, 0) + 1.7, 0] });
  await stream.whenReady();
  scene.player({ position: [0, 0], yaw: 0 });
  const q = new URLSearchParams(location.search);
  if (q.get('navmesh') === '1' || Number(q.get('agents')) > 0) await addNavigation(scene, kit, Number(q.get('agents') || 0));
}

async function addNavigation(scene, kit, count) {
  const nav = scene.navmesh({ name: 'land', agent: { radius: 0.4, height: 1.8, maxSlope: 38, stepHeight: 0.4 }, cellSize: 0.25, tileSize: 32, around: { radius: 96, hysteresis: 32 } });
  scene.engine.bigworld.nav = nav;
  await nav.whenReady();
  if (!count) return;
  const rand = kit.noise.rng(7);
  const body = await scene.build((p, k) => ({ parts: [{ mesh: k.cylinder(0.26, 1.3, { segments: 10 }).merge(k.sphere(0.26, { widthSegments: 10, heightSegments: 7 }).translate(0, 1.3, 0)), material: { name: 'agent', color: '#e0d6c2', roughness: 0.7 } }] }));
  const crowd = nav.crowd({ budget: 1.5 });
  const near = () => {
    const c = scene.engine.camera.position;
    for (let i = 0; i < 12; i++) { const a = rand() * Math.PI * 2, r = 8 + rand() * 60, hit = nav.nearest([c[0] + Math.cos(a) * r, c[1], c[2] + Math.sin(a) * r], { extents: [2, 200, 2] }); if (hit) return hit.point; }
    return null;
  };
  crowd.onArrive = (a) => { const p = near(); if (p) a.moveTo(p); };
  for (let i = 0; i < count; i++) {
    const p = near(); if (!p) continue;
    const id = scene.add(body, { position: p, static: false, name: 'agent ' + i, collider: false });
    crowd.add({ position: p, entity: id, maxSpeed: 1.2 + rand() * 1.6, radius: 0.35 }).moveTo(near() || p);
  }
  scene.system(() => {
    const c = scene.engine.camera.position;
    for (const a of crowd.agents) {
      const far = Math.hypot(a.position[0] - c[0], a.position[2] - c[2]) > 90;
      if (far || a.state === 'failed' || a.state === 'partial') { const p = near(); if (p) { if (far) a.teleport(p); a.moveTo(near() || p); } }
    }
  }, 5);
  scene.engine.bigworld.crowd = crowd;
}
