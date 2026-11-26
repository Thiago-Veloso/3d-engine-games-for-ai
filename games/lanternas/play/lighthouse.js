import { lighthouse as T } from './tuning.js';

export function createLighthouse(scene, { place, shipPlace, models }) {
  const world = scene.world;
  const towerId = scene.add(models.lighthouse, { position: place.position.slice(), name: 'lighthouse' });
  const doorPos = [place.door[0] - 0.6, place.door[1], place.door[2]];
  const doorId = scene.add(models.door, { position: doorPos, static: false, name: 'lighthouse door' });
  const lamp = [place.position[0], place.top[1] + 1.4, place.position[2]];
  const beamId = scene.add(models.beam, { position: lamp.slice(), scale: 0.001, static: false, collider: false, name: 'lighthouse beam' });
  const spot = scene.light({ type: 'spot', position: lamp.slice(), direction: [0, 0, 1], angle: T.beamAngle, softness: 0.4, intensity: T.beamIntensity, range: T.beamRange, color: T.beamColor, name: 'lighthouse beam light' });
  const dark = (id) => Object.assign(world.get(id, 'light'), { intensity: 0, range: T.offRange });
  dark(spot);
  const lampLight = scene.light({ position: lamp.slice(), color: T.beamColor, intensity: T.lampIntensity, range: T.lampRange, name: 'lighthouse lamp' });
  dark(lampLight);
  const shipId = scene.add(models.ship, { position: shipPlace.position.slice(), rotation: [0, shipPlace.yaw, 0], static: false, collider: false, name: 'ship' });
  const toIsland = Math.atan2(place.position[0] - shipPlace.position[0], place.position[2] - shipPlace.position[2]) * 180 / Math.PI;

  const house = {
    open: false, lit: false, angle: 0,
    door: place.door, top: place.top, lamp,
    async openDoor() {
      if (house.open) return;
      house.open = true;
      for (const c of scene.colliders(doorId)) c.enabled = false;
      await scene.animate(doorId, { 'transform.rotation': [0, -105, 0] }, { duration: 1.2, ease: 'out' });
    },
    lightBeam() {
      if (house.lit) return;
      house.lit = true;
      Object.assign(world.get(spot, 'light'), { intensity: T.beamIntensity, range: T.beamRange });
      Object.assign(world.get(lampLight, 'light'), { intensity: T.lampIntensity, range: T.lampRange });
      scene.animate(beamId, { 'transform.scale': 1 }, { duration: 0.8, ease: 'out' });
      scene.animate(shipId, { 'transform.rotation': [0, toIsland, 0] }, { duration: T.shipTurnTime, ease: 'inOut' });
    },
    update(dt) {
      if (!house.lit) return;
      house.angle += T.beamSpin * dt;
      const a = house.angle * Math.PI / 180, tilt = T.beamTilt * Math.PI / 180;
      const l = world.get(spot, 'light');
      l.direction = [Math.sin(a) * Math.cos(tilt), Math.sin(tilt), Math.cos(a) * Math.cos(tilt)];
      const tr = world.get(beamId, 'transform');
      tr.rotation[0] = -T.beamTilt; tr.rotation[1] = house.angle; tr.rotation[2] = 0;
    },
    reset() {
      house.open = false; house.lit = false; house.angle = 0;
      for (const c of scene.colliders(doorId)) c.enabled = true;
      world.get(doorId, 'transform').rotation = [0, 0, 0];
      dark(spot);
      dark(lampLight);
      world.get(beamId, 'transform').scale = 0.001;
      world.get(shipId, 'transform').rotation = [0, shipPlace.yaw, 0];
    },
    ids: { towerId, doorId, beamId, shipId, spot },
  };
  return house;
}
