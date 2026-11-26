import { lightClearing } from '../lighting/daylight.js';
import { setupStage } from '../stage.js';
import { makeClearing, pathX } from '../world/clearing.js';

export const HERO_SPOT = { z: 1.2, yaw: 25 };
export const HERO_GAME_CAMERA = { position: [0, 11, 13.1], target: [0, 0.9, 1.4], fov: 40 };

const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
export const HERO_POSES = {
  swing: { 'upperarm.R': [[X, -165], [Z, 8]], 'upperarm.L': [[X, -150], [Z, -8]], 'forearm.R': [[X, -45]], 'forearm.L': [[X, -55]], spine: [[X, -8]], chest: [[X, -6], [Y, 10]], 'thigh.L': [[X, -20]], 'shin.L': [[X, 15]], 'thigh.R': [[X, 12]] },
  raise: { 'upperarm.L': [[Z, 88]], 'upperarm.R': [[Z, -88]], 'forearm.R': [[X, -95]], head: [[Y, 20]] },
  stride: { 'thigh.L': [[X, -35]], 'shin.L': [[X, 20]], 'foot.L': [[X, 15]], 'thigh.R': [[X, 22]], 'shin.R': [[X, 45]], 'foot.R': [[X, -10]], 'upperarm.L': [[X, 30]], 'upperarm.R': [[X, -35]], 'forearm.R': [[X, -30]], 'forearm.L': [[X, -15]], chest: [[Y, -8]] },
  carry: { 'upperarm.L': [[X, -60], [Z, -10]], 'upperarm.R': [[X, -60], [Z, 10]], 'forearm.L': [[X, -55]], 'forearm.R': [[X, -55]], spine: [[X, 12]], 'thigh.L': [[X, -45]], 'thigh.R': [[X, -45]], 'shin.L': [[X, 70]], 'shin.R': [[X, 70]], 'foot.L': [[X, -25]], 'foot.R': [[X, -25]], hips: [[X, 10]] },
};

const quat = (axis, deg) => { const a = deg * Math.PI / 360, s = Math.sin(a); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(a)]; };
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];

export function holdHeroPose(scene, id, pose) {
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

export async function heroStage(scene, kit, mode) {
  if (mode === 'clearing') {
    await setupStage(scene, kit);
    const g = makeClearing(kit.noise), { z, yaw } = HERO_SPOT, x = pathX(z);
    scene.camera(HERO_GAME_CAMERA);
    return scene.add(await scene.asset('hero', {}), { position: [x, g.height(x, z), z], rotation: [0, yaw, 0] });
  }
  scene.controller('none');
  lightClearing(scene);
  const ground = await scene.build((p, k) => ({ mesh: k.plane(60, 60, { segX: 4, segZ: 4 }), material: { name: 'hero stage grass', color: '#62952f', roughness: 0.95, specular: 0.3 } }));
  scene.add(ground, { collider: false });
  if (mode === 'pose') {
    const hero = await scene.asset('hero', {});
    const names = Object.keys(HERO_POSES), yaws = [30, 0, 70, 35];
    const ids = names.map((n, i) => scene.add(hero, { position: [(i - 1.5) * 1.25, 0, 0], rotation: [0, yaws[i], 0] }));
    names.forEach((n, i) => holdHeroPose(scene, ids[i], HERO_POSES[n]));
    scene.camera({ position: [0, 1.5, 6.4], target: [0, 0.9, 0], fov: 32 });
    return ids;
  }
  const looks = mode === 'helmet' ? [{}, { helmet: 1 }, { helmet: 2 }, { helmet: 3 }] : [{ look: 'grey' }, {}];
  const ids = [];
  for (let i = 0; i < looks.length; i++) ids.push(scene.add(await scene.asset('hero', looks[i]), { position: [(i - (looks.length - 1) / 2) * 1.0, 0, 0], rotation: [0, 20, 0] }));
  scene.camera({ position: [0, 1.4, 5.2], target: [0, 0.95, 0], fov: 32 });
  return ids;
}
