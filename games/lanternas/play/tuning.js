export const clock = {
  startHour: 17.0,
  nightHour: 19.0,
  runSeconds: 240,
};

export const hero = {
  walkSpeed: 3.4,
  runSpeed: 6.0,
  accel: 14,
  turnRate: 12,
  gravity: 20,
  radius: 0.3,
  height: 1.7,
  knockback: 7,
  knockbackTime: 0.35,
  invulnerable: 1.2,
  collapseTime: 1.4,
  maxHits: 3,
};

export const heroMotion = {
  thighWalk: 30, thighRun: 44,
  kneeRest: 6, kneeWalk: 40, kneeRun: 85,
  bobWalk: 0.035, bobRun: 0.06, crouchRun: 0.04,
  hipYaw: 6, hipRoll: 3, spineYaw: 8, spineRun: 10,
  armWalk: 22, armRun: 40, elbowRest: 8, elbowWalk: 12, elbowRun: 70, lanternArm: 0.35,
  breathRate: 1.7, breathLift: 0.004, breathPitch: 1.5,
  staggerTime: 0.45, hitBack: 22, hitArms: 30, hitKnee: 20, hitDrop: 0.06,
  fallKnee: 60, fallCurl: 25, fallReach: 50, fallArms: 25, fallDrop: 0.1,
};

export const camera = {
  distance: 4.6,
  height: 1.55,
  minPitch: -55,
  maxPitch: 35,
  startPitch: -14,
  mouseScale: 0.0025,
  padScale: 2.6,
  lag: 14,
  probeRadius: 0.25,
  wallMargin: 0.15,
  fov: 60,
};

export const handLantern = {
  color: '#ffa04a',
  intensity: 0.0005,
  range: 3.6,
  offset: [0.316, 0.743, 0.201],
  levels: [1, 0.55, 0.25],
  refillRate: 0.8,
  flameGlow: 0.003,
};

export const lantern = {
  lampHeight: 2.15,
  color: '#ffb35c',
  intensity: 0.006,
  range: 3.2,
  flicker: 0.08,
  shadow: false,
  pool: { color: '#ffbb6a', intensity: 0.03, angle: 132, softness: 0.14, range: 11, drop: 0.3 },
  glassGlow: 0.006,
  duskBoost: [[17, 60], [17.6, 30], [18, 10], [18.5, 2.5], [19, 1]],
  safeRadius: 5,
  offRange: 0.01,
  safeMark: { scale: 1.08, depth: 14, albedo: 0.55, opacity: 0.85, fade: [17.45, 18.25], rise: 3 },
  reach: 2.3,
  sparks: { count: 46, size: 0.04, life: 0.9, speed: 3.2, gravity: 7, color: '#ffc46b', upward: 1.4, emissive: 0.002 },
  sparkGlow: 0.002,
};

export const shadows = {
  seed: 7,
  firstDarkness: 0.06,
  maxAlive: [3, 16],
  spawnEvery: [7, 1.1],
  speed: [1.1, 4.2],
  spawnRing: [14, 26],
  keepAway: 3,
  touchRadius: 0.75,
  wobble: 0.6,
  eyeGlow: 0.008,
  dissolveTime: 0.45,
  riseTime: 0.8,
  clearOnRespawn: 16,
  lostSpeedBoost: 1.6,
  dissolveBurst: { count: 26, size: 0.14, life: 0.8, speed: 1.4, gravity: -1.5, color: '#140f1c', upward: 1 },
};

export const lighthouse = {
  doorReach: 2.6,
  lampReach: 2.6,
  climbFade: 0.7,
  offRange: 0.01,
  beamColor: '#ffb060',
  beamIntensity: 6,
  shaft: { length: 90, base: 0.35, end: 8, color: '#ffae58', strength: 0.0025, opacity: 0.05 },
  shaftMist: { color: [1, 0.48, 0.15], glow: 2.2e-5, reach: 60, angle: 7 },
  lampIntensity: 0.02,
  lampRange: 9,
  beamRange: 120,
  beamAngle: 14,
  beamTilt: -11,
  beamSpin: 40,
  shipTurnTime: 6,
  endDelay: 4,
};

export const ui = {
  openingLine: 'Light the path to the lighthouse before night.',
  openingSeconds: 5,
  winTitle: 'The ship is turning home.',
  loseTitle: 'Night fell.',
  collapseFade: 0.5,
};
