// Hinged door: a dynamic body on a hinge joint (limits, a little friction) that the walker pushes open, and that the
// interact action swings open or shut with a spring toward the target; it creaks while it swings fast and thuds shut.
// addDoor(scene, { entity, hinge: [x, y, z] world, openAngle (deg, the inward direction's sign: negative turns clockwise seen
// from above), reach, prompt }) -> { joint, open(bool), state }.
const TUNE = { friction: 3, springHz: 1.8, springDamping: 0.8, creakSpeed: 0.35, settle: 2.5, reach: 2.6 };

export function addDoor(scene, { entity, hinge, openAngle = 100, reach = TUNE.reach, prompt = null }) {
  const ph = scene.physics, body = scene.world.get(entity, 'body');
  const joint = ph.joint('hinge', { a: body, anchor: hinge, axis: [0, 1, 0], limits: openAngle > 0 ? [-1, openAngle + 5] : [openAngle - 5, 1],
    motor: { speed: 0, maxTorque: TUNE.friction } });
  const state = { open: false, swing: 0, lastCreak: -9, wasOpen: false };
  const creak = scene.sound('creak', { entity, offset: [0.05, 1.6, 0], refDistance: 2, maxDistance: 25, playing: false, volume: 0.55 });
  const swingTo = (open) => {
    state.open = open; state.swing = TUNE.settle;
    joint.spring = { angle: ((open ? openAngle : 0) * Math.PI) / 180, hertz: TUNE.springHz, damping: TUNE.springDamping };
    body.wake();
  };
  // looking at the door within reach: E swings it the other way
  const lookingAtDoor = () => {
    const cam = scene.engine.camera, hit = ph.raycast(cam.position, cam.forward(), reach, { exclude: scene.engine.player.ctrl ? [scene.engine.player.ctrl.collider] : [] });
    return hit && hit.entity === entity;
  };
  scene.input.onAction('interact', () => { if (lookingAtDoor()) swingTo(Math.abs(joint.angle) < Math.abs(openAngle) / 2); });
  let t = 0;
  scene.system((world, dt) => {
    t += dt;
    if (state.swing > 0 && (state.swing -= dt) <= 0) joint.spring = null;                         // let it rest where it got to
    const w = Math.abs(body.angularVelocity?.[1] ?? 0), ang = Math.abs(joint.angle);
    if (w > TUNE.creakSpeed && t - state.lastCreak > 1.2 && ang > 4) { creak.play(); state.lastCreak = t; }
    const isOpen = ang > 6;
    if (state.wasOpen && !isOpen && w > 0.4) scene.audio.play('thud', { position: hinge, refDistance: 2, maxDistance: 30, volume: 0.8 });
    state.wasOpen = isOpen;
    if (prompt && scene.engine.controller == null && lookingAtDoor()) prompt.want(ang < Math.abs(openAngle) / 2 ? 'open the door' : 'close the door');
  });
  return { joint, state, open: swingTo };
}
