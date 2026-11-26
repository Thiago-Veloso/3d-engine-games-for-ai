import { hero as H, heroMotion as M } from './tuning.js';
import { mix } from '../sounds/mix.js';

const DEG = Math.PI / 180;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const lerp = (a, b, t) => a + (b - a) * t;
const NAMES = ['hips', 'spine', 'neck', 'head', 'thigh.L', 'shin.L', 'foot.L', 'thigh.R', 'shin.R', 'foot.R', 'arm.L', 'forearm.L', 'arm.R', 'forearm.R'];

function turn(pose, o, x, y, z) {
  const hx = x * DEG * 0.5, hy = y * DEG * 0.5, hz = z * DEG * 0.5;
  const sx = Math.sin(hx), cx = Math.cos(hx), sy = Math.sin(hy), cy = Math.cos(hy), sz = Math.sin(hz), cz = Math.cos(hz);
  const ax = cy * sx, ay = sy * cx, az = -sy * sx, aw = cy * cx;
  const dx = ax * cz + ay * sz, dy = ay * cz - ax * sz, dz = aw * sz + az * cz, dw = aw * cz - az * sz;
  const qx = pose[o + 3], qy = pose[o + 4], qz = pose[o + 5], qw = pose[o + 6];
  pose[o + 3] = qw * dx + qx * dw + qy * dz - qz * dy;
  pose[o + 4] = qw * dy - qx * dz + qy * dw + qz * dx;
  pose[o + 5] = qw * dz + qx * dy - qy * dx + qz * dw;
  pose[o + 6] = qw * dw - qx * dx - qy * dy - qz * dz;
}

export function animateHero(scene, hero) {
  const anim = scene.skeleton(hero.id);
  if (!anim) return null;
  const sk = anim.skeleton, J = {};
  for (const n of NAMES) J[n] = sk.joint(n) * 10;
  const S = mix.steps;
  const state = { phase: 0, t: 0, stagger: 0 };
  const push = hero.push;
  hero.push = (dx, dz) => { push(dx, dz); state.stagger = M.staggerTime; };
  anim.onPose = (pose, a, dt) => {
    state.t += dt;
    state.stagger = Math.max(0, state.stagger - dt);
    const grounded = hero.ctrl.grounded;
    const v = hero.knockT > 0 ? 0 : hero.speed;
    const move = clamp01(v / H.walkSpeed) * (grounded ? 1 : 0.4);
    const run = clamp01((v - H.walkSpeed) / (H.runSpeed - H.walkSpeed));
    state.phase = (state.phase + Math.PI * v * dt / lerp(S.walkStride, S.runStride, run)) % (Math.PI * 2);
    const p = state.phase, s = Math.sin(p), c = Math.cos(p);
    const fall = clamp01(-hero.tilt / 80);
    const hit = Math.sin(clamp01(state.stagger / M.staggerTime) * Math.PI);
    const breath = Math.sin(state.t * M.breathRate) * (1 - move);

    const thigh = lerp(M.thighWalk, M.thighRun, run) * move;
    const knee = lerp(M.kneeWalk, M.kneeRun, run) * move;
    const kneeL = M.kneeRest * move + knee * Math.max(0, c) + M.fallKnee * fall + M.hitKnee * hit;
    const kneeR = M.kneeRest * move + knee * Math.max(0, -c) + M.fallKnee * fall + M.hitKnee * hit;
    turn(pose, J['thigh.L'], -s * thigh - kneeL * 0.35, 0, 0);
    turn(pose, J['shin.L'], kneeL, 0, 0);
    turn(pose, J['foot.L'], -kneeL * 0.35 + s * thigh * 0.3, 0, 0);
    turn(pose, J['thigh.R'], s * thigh - kneeR * 0.35, 0, 0);
    turn(pose, J['shin.R'], kneeR, 0, 0);
    turn(pose, J['foot.R'], -kneeR * 0.35 - s * thigh * 0.3, 0, 0);

    pose[J.hips + 1] += (Math.cos(2 * p) * 0.5 + 0.5) * lerp(M.bobWalk, M.bobRun, run) * move - M.crouchRun * run - M.fallDrop * fall - M.hitDrop * hit + breath * M.breathLift;
    turn(pose, J.hips, 0, s * M.hipYaw * move, -c * M.hipRoll * move);
    turn(pose, J.spine, M.spineRun * run - M.hitBack * hit + M.fallCurl * fall + breath * M.breathPitch, -s * M.spineYaw * move, c * M.hipRoll * move);
    turn(pose, J.neck, -M.spineRun * run * 0.5 + M.hitBack * hit * 0.4, 0, 0);
    turn(pose, J.head, M.fallCurl * fall * 0.6 - M.hitBack * hit * 0.3, 0, 0);

    const armR = lerp(M.armWalk, M.armRun, run) * move;
    const elbowR = lerp(M.elbowWalk, M.elbowRun, run) * move + M.elbowRest;
    turn(pose, J['arm.R'], -s * armR - M.fallReach * fall, 0, -M.hitArms * hit - M.fallArms * fall - breath * 0.6);
    turn(pose, J['forearm.R'], -elbowR - M.fallReach * fall * 0.5, 0, 0);
    turn(pose, J['arm.L'], s * armR * M.lanternArm - M.fallReach * fall * 0.6, 0, M.hitArms * hit * 0.6 + M.fallArms * fall + breath * 0.6);
    turn(pose, J['forearm.L'], -(elbowR * M.lanternArm + M.elbowRest), 0, 0);
  };
  return state;
}
