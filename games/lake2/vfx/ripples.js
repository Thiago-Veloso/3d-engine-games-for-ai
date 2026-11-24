// Ripples around the float: rings of light spreading on the water (a nearly clear disc whose color hook draws them, added
// over the water), from the last three disturbances (the float landing, a nibble, the bite, a fish thrashing) plus the
// slow rings of the float bobbing at rest. await makeRipples(scene, { level }) -> { at(x, z), pulse(strength), idle(0..1), show(bool) }.
export const RIPPLE = { size: 3.4, speed: 0.42, fade: 1.1, brightness: 1.4 };

export async function makeRipples(scene, { level = 0 } = {}) {
  const R = RIPPLE.size;
  const asset = await scene.build((p, kit) => ({
    parts: [{ mesh: kit.plane(R, R), material: { name: 'float ripples', color: '#ffffff', opacity: 0.004, roughness: 1, castShadow: false, params: [-99, 0, -99, 0, -99, 0, 0, 0],
      shader: { color: /* wgsl */ `
        let d = length(uv);   // the plane's uv is in meters from its center
        var ring = 0.0;
        let ev = array<vec2f, 3>(mat.user[0].xy, mat.user[0].zw, mat.user[1].xy);
        for (var i = 0; i < 3; i++) {
          let a = t - ev[i].x;
          if (a > 0.0 && a < 5.0) {
            let r1 = 0.05 + a * ${RIPPLE.speed}; let w1 = 0.022 + a * 0.03;
            let r2 = 0.03 + a * ${(RIPPLE.speed * 0.68).toFixed(3)}; let w2 = 0.018 + a * 0.024;
            ring += ev[i].y * exp(-a * ${RIPPLE.fade}) * (exp(-pow((d - r1) / w1, 2.0)) + 0.55 * exp(-pow((d - r2) / w2, 2.0)));
          }
        }
        let idle = mat.user[1].z * 0.3 * (0.5 + 0.5 * sin(t * 2.4 - d * 15.0)) * exp(-d * 4.0) * smoothstep(0.02, 0.07, d);
        let edge = smoothstep(${(R / 2).toFixed(2)}, ${(R / 2 - 0.3).toFixed(2)}, d);
        col = vec3f(0.9, 0.94, 1.0) * (ring + idle) * edge * mat.user[1].w * ${RIPPLE.brightness.toFixed(2)};` } } }],
  }), {});
  const id = scene.add(asset, { position: [0, level + 0.006, 0], static: false, collider: false, name: 'float ripples' });
  const mat = asset.parts[0].material, u = mat.spec.params, tr = scene.world.get(id, 'transform');
  let next = 0;
  const write = () => scene.engine.renderer.writeMaterial(mat);
  return {
    at(x, z) { tr.position[0] = x; tr.position[2] = z; },
    /** A new ring set from here, strength 0..1. */
    pulse(strength = 1) { const k = [0, 2, 4][next]; next = (next + 1) % 3; u[k] = scene.engine.renderer.time; u[k + 1] = strength; write(); },
    idle(a) { if (u[6] !== a) { u[6] = a; write(); } },
    show(on) { const v = on ? 1 : 0; if (u[7] !== v) { u[7] = v; write(); } },
  };
}
