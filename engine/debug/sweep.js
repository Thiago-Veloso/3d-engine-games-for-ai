import { scene, walkable } from './audit.js';

const r2 = (v) => +v.toFixed(2);

export async function viewpoints(e, { count = 6, spacing = 2, start = true, bounds = null } = {}) {
  const ctx = scene(e), eye = e.player.eye, floors = [];
  let b = bounds;
  if (!b) {
    const src = (ctx.solid.length ? ctx.solid : ctx.objects).filter((o) => !o.terrain), q = (arr, t) => arr[Math.min(arr.length - 1, Math.floor(t * arr.length))];
    if (src.length) {
      const xs = src.map((o) => (o.box.min[0] + o.box.max[0]) / 2).sort((a, c) => a - c), zs = src.map((o) => (o.box.min[2] + o.box.max[2]) / 2).sort((a, c) => a - c);
      b = { min: [q(xs, 0.1) - 3, 0, q(zs, 0.1) - 3], max: [q(xs, 0.9) + 3, 0, q(zs, 0.9) + 3] };
    }
  }
  const { pickRay } = await import('./pick.js');
  const seen = async (f) => { const h = await pickRay(e, [f.x, f.y + 1.2, f.z], [0, -1, 0], { maxDist: 1.6 }); return h && h.distance > 0.9 && h.distance < 1.5; };
  for (const f of walkable(e, ctx, { spacing, maxSamples: 4000, bounds: b })) {
    const up = e.physics.raycast([f.x, f.y + 0.05, f.z], [0, 1, 0], eye + 0.3, { filter: (c) => !c.body?.dynamic && !c.character && !c.trigger });
    if (!up) floors.push(f);
  }
  if (!floors.length) return [];
  const cx = floors.reduce((s, f) => s + f.x, 0) / floors.length, cz = floors.reduce((s, f) => s + f.z, 0) / floors.length;
  const picked = [];
  const st = e.player.start;
  let first = st && start ? floors.reduce((a, f) => (Math.hypot(f.x - st.x, f.z - st.z) < Math.hypot(a.x - st.x, a.z - st.z) ? f : a)) : floors.reduce((a, f) => (Math.hypot(f.x - cx, f.z - cz) < Math.hypot(a.x - cx, a.z - cz) ? f : a));
  if (!(await seen(first))) first = floors.find((f) => f !== first) || first;
  picked.push(first);
  const d = floors.map((f) => Math.hypot(f.x - first.x, f.z - first.z, (f.y - first.y) * 3));
  while (picked.length < count) {
    let k = -1, best = 0;
    for (let i = 0; i < floors.length; i++) if (d[i] > best) { best = d[i]; k = i; }
    if (k < 0 || best < spacing) break;
    const f = floors[k];
    if (!(await seen(f))) { d[k] = 0; continue; }
    picked.push(f);
    for (let i = 0; i < floors.length; i++) d[i] = Math.min(d[i], Math.hypot(floors[i].x - f.x, floors[i].z - f.z, (floors[i].y - f.y) * 3));
  }
  return picked.map((f, i) => {
    let tx = cx, tz = cz;
    if (Math.hypot(f.x - cx, f.z - cz) < 3) { const far = floors.reduce((a, g) => (Math.hypot(g.x - f.x, g.z - f.z) > Math.hypot(a.x - f.x, a.z - f.z) ? g : a)); tx = far.x; tz = far.z; }
    const yaw = Math.atan2(-(tx - f.x), -(tz - f.z)) * 180 / Math.PI;
    return { label: `eye ${i + 1} (${r2(f.x)}, ${r2(f.z)})${f.on ? ' on ' + f.on : ''}`, position: [r2(f.x), r2(f.y + eye), r2(f.z)], yaw: r2(yaw), pitch: -6 };
  });
}

export async function sweep(e, api, { cams = 'auto', count = 6, hours = null, qualities = null, width = 480, height = 270, labels = false, title = '', light = true } = {}) {
  const views = cams === 'auto' || !cams ? await viewpoints(e, { count }) : cams.map((c, i) => ({ label: c.label || `camera ${i + 1}`, ...c }));
  if (!views.length) throw new Error('sweep: no cameras (no walkable floor found; give cams)');
  const H = hours?.length ? hours : [e.env.time ?? 12], Q = qualities?.length ? qualities : [e.renderer.qualityName];
  const cols = H.length * Q.length, rows = views.length, pad = 28, head = 22;
  const sheet = document.createElement('canvas'); sheet.width = cols * width; sheet.height = pad + head + rows * height;
  const g = sheet.getContext('2d');
  g.fillStyle = '#111'; g.fillRect(0, 0, sheet.width, sheet.height);
  g.font = '14px system-ui'; g.fillStyle = '#ddd'; g.fillText(title || `${e.gameName || ''} sweep: ${rows} cameras x ${H.length} hours x ${Q.length} qualities`, 10, 19);
  const prev = { cam: api.getCamera(), time: e.env.time, quality: e.renderer.qualityName, size: e.renderer.fixedSize };
  const { drawLabels, labels: findLabels } = labels ? await import('./pick.js') : {};
  const L = light ? await import('./light.js') : null, stats = [];
  e.renderer.fixedSize = [width, height];
  for (let qi = 0; qi < Q.length; qi++) {
    if (e.renderer.qualityName !== Q[qi]) { api.setQuality(Q[qi]); e.renderer.fixedSize = [width, height]; await api.idle(4); }
    for (let hi = 0; hi < H.length; hi++) {
      const col = qi * H.length + hi;
      e.env.time = H[hi];
      g.font = '13px system-ui'; g.fillStyle = '#ddd'; g.fillText(`${H[hi]} h  |  ${Q[qi]}`, col * width + 8, pad + 15);
      for (let ri = 0; ri < rows; ri++) {
        const v = views[ri];
        api.setCamera(v);
        await e.renderer.settleExposure(() => e.render());
        await e.renderer.renderPaced(() => e.render(), Math.max(4, e.renderer.settleFrames()) - 1);
        const pending = L ? e.renderer.armLightStats() : null;
        e.render();
        const th = light === true ? {} : light || {}, display = L ? L.grabDisplay(e, th) : null;
        const x = col * width, y = pad + head + ri * height;
        g.drawImage(e.canvas, x, y, width, height);
        if (L) { const [raw, disp] = await Promise.all([pending, display]); stats.push({ camera: v.label, hour: H[hi], quality: Q[qi], ...L.analyze(raw, disp, th) }); }
        if (labels) drawLabels(g, await findLabels(e, api.project, { width, height, max: 16 }), x, y, x + width);
        g.font = '13px system-ui'; const text = `${v.label}  |  ${H[hi]} h  |  ${Q[qi]}`;
        g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(x, y, g.measureText(text).width + 14, 20); g.fillStyle = '#fff'; g.fillText(text, x + 7, y + 14);
      }
    }
  }
  e.renderer.fixedSize = prev.size;
  if (e.renderer.qualityName !== prev.quality) api.setQuality(prev.quality);
  e.env.time = prev.time;
  api.setCamera(prev.cam);
  return { image: sheet.toDataURL('image/png'), cameras: views, hours: H, qualities: Q, ...(L ? { light: stats } : {}) };
}
