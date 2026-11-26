import { lightClearing } from '../lighting/daylight.js';
import { setupStage } from '../stage.js';
import { makeClearing, pathX } from '../world/clearing.js';

export const CHARACTER_SPOT = { z: 1.2, yaw: 25 };
export const GAME_CAMERA = { position: [0, 11, 13.1], target: [0, 0.9, 1.4], fov: 40 };

export async function characterStage(scene, kit, mode) {
  if (mode === 'clearing' || mode === 'compare') return onClearing(scene, kit, mode === 'compare');
  scene.controller('none');
  lightClearing(scene);
  const ground = await scene.build((p, k) => ({ mesh: k.plane(60, 60, { segX: 4, segZ: 4 }), material: { name: 'character stage grass', color: '#62952f', roughness: 0.95, specular: 0.3 } }));
  scene.add(ground, { collider: false });
  const miner = await scene.asset('miner', {});
  const helmeted = await scene.asset('miner', { helmet: 1 });
  const yaws = mode === 'pose' ? [0, 35, 0, 35] : [0, 45, 90, 180, 0, 45];
  const ids = yaws.map((yaw, i) => scene.add(i >= 4 ? helmeted : miner, { position: [(i - (yaws.length - 1) / 2) * 1.3, 0, 0], rotation: [0, yaw, 0] }));
  if (mode === 'pose') POSES.forEach((pose, i) => holdPose(scene, ids[i], pose));
  scene.camera({ position: [0, 1.6, 6.2], target: [0, 0.85, 0], fov: 32 });
  return ids;
}

export const COMPARE_OFFSET = 1.4;

async function onClearing(scene, kit, compare) {
  await setupStage(scene, kit);
  const g = makeClearing(kit.noise);
  const { z, yaw } = CHARACTER_SPOT, x = pathX(z);
  scene.camera(GAME_CAMERA);
  const styles = compare ? ['chunky', 'chibi'] : ['chunky'];
  const ids = [];
  for (const [i, style] of styles.entries()) {
    const px = x + (compare ? (i - 0.5) * COMPARE_OFFSET : 0);
    ids.push(scene.add(await scene.asset('miner', { style }), { position: [px, g.height(px, z), z], rotation: [0, yaw, 0] }));
  }
  return ids;
}

const quat = (axis, deg) => { const a = deg * Math.PI / 360, s = Math.sin(a); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(a)]; };
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];

export const POSES = [
  { 'upperarm.R': [[X, -150], [Z, 10]], 'forearm.R': [[X, -50]], 'upperarm.L': [[X, -70]], 'forearm.L': [[X, -70]], 'fingers.R': [[Z, 80]], 'thumb.R': [[Z, -40]], 'fingers.L': [[Z, -80]], spine: [[Y, 25], [X, -10]], head: [[Y, -20], [X, 10]] },
  { 'thigh.L': [[X, -70]], 'shin.L': [[X, 95]], 'foot.L': [[X, -20]], 'thigh.R': [[X, 25]], 'shin.R': [[X, 40]], 'toe.R': [[X, 30]], 'upperarm.L': [[X, 35]], 'upperarm.R': [[X, -45]], 'forearm.R': [[X, -40]], chest: [[X, 12]] },
  { 'upperarm.L': [[X, -85], [Z, -15]], 'upperarm.R': [[X, -85], [Z, 15]], 'forearm.L': [[X, -45]], 'forearm.R': [[X, -45]], 'shoulder.L': [[Z, 12]], 'shoulder.R': [[Z, -12]], spine: [[X, 15]], 'thigh.L': [[X, -95]], 'thigh.R': [[X, -95]], 'shin.L': [[X, 120]], 'shin.R': [[X, 120]], 'foot.L': [[X, -25]], 'foot.R': [[X, -25]], head: [[X, 20]] },
  { 'upperarm.L': [[Z, 80]], 'upperarm.R': [[Z, -80]], 'forearm.L': [[Z, 60]], 'forearm.R': [[X, -110]], neck: [[Y, 30]], head: [[Y, 30], [Z, 10]], chest: [[Y, -25]], spine: [[Z, 12]] },
];

function holdPose(scene, id, pose) {
  const anim = scene.skeleton(id), skel = anim.skeleton;
  anim.onPose = (p) => {
    for (const [name, list] of Object.entries(pose)) {
      const j = skel.joint(name);
      let q = [p[j * 10 + 3], p[j * 10 + 4], p[j * 10 + 5], p[j * 10 + 6]];
      for (const [axis, deg] of list) q = qmul(q, quat(axis, deg));
      p.set(q, j * 10 + 3);
    }
  };
}
