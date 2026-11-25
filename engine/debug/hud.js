export function inView(e) {
  let best = null;
  for (const it of e.renderer?.visible?.main || []) {
    const base = it.group?.mesh, tris = (it.mesh?.triangles || 0) * (it.count || 1);
    if (!base || (best && best.tris >= tris)) continue;
    best = { tris, asset: base.label || 'mesh', level: it.mesh.lodLevel || 0, levels: (base.lods?.length || 0) + 1 };
  }
  return best;
}
export function viewLine(e) {
  const v = inView(e), s = e.renderer.stats;
  return `view ${e.renderer.debug || 'lit'}   rt ${e.renderer.rayTracingState()}   tris ${s.triangles >= 1e6 ? (s.triangles / 1e6).toFixed(2) + 'M' : (s.triangles / 1e3).toFixed(1) + 'k'}` + (v ? `   ${v.asset} LOD ${v.level}/${v.levels - 1}` : '');
}

export class Hud {
  constructor(parent, visible = true) {
    this.el = document.createElement('div');
    this.el.style.cssText = 'position:fixed;left:10px;top:10px;font:12px/1.45 ui-monospace,Menlo,monospace;color:#e8ecef;background:rgba(10,14,18,.55);padding:8px 10px;border-radius:6px;pointer-events:none;white-space:pre;z-index:5';
    this.msg = document.createElement('div');
    this.msg.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;font:15px system-ui;color:#dfe6ea;background:#0b0f12;z-index:6;transition:opacity .6s';
    parent.append(this.el, this.msg);
    this.visible = visible;
    this.el.style.display = visible ? '' : 'none';
    this.t = 0;
  }
  toggle() { this.visible = !this.visible; this.el.style.display = this.visible ? '' : 'none'; }
  loading(text) { this.msg.textContent = text; this.msg.style.opacity = 1; this.msg.style.display = 'flex'; }
  error(text) { this.msg.style.display = 'flex'; this.msg.style.opacity = 1; this.msg.style.color = '#ff9b8a'; this.msg.style.whiteSpace = 'pre-wrap'; this.msg.style.padding = '40px'; this.msg.textContent = 'Error\n\n' + text; }
  update(e) {
    if (this.msg.style.display !== 'none' && !e.failed && e.frames > 2) {
      const tp = e.textures;
      const r = e.renderer, lighting = r.lightingSettling?.();
      if (tp.loading) this.msg.textContent = `Preparing textures ${tp.done}/${tp.done + tp.pending}`;
      else if (e.perf?.state === 'tuning') this.msg.textContent = 'Tuning graphics for this machine...';
      else if (lighting && performance.now() - (this.lightT ??= performance.now()) < 10000) this.msg.textContent = 'Lighting...';
      else { r.exposureInstant = false; this.msg.style.opacity = 0; setTimeout(() => (this.msg.style.display = 'none'), 600); }
    }
    if (!this.visible || performance.now() - this.t < 250) return;
    this.t = performance.now();
    const s = e.renderer.stats, c = e.camera.position;
    this.el.textContent =
      `${e.fps.toFixed(0)} fps   gpu ${s.gpuTiming ? s.gpuMs.toFixed(1) + ' ms' : 'off (?timing=1)'}   cpu ${s.cpuMs.toFixed(1)} ms\n` +
      `${s.width}x${s.height} (${(s.pixels / 1e6).toFixed(2)} Mpx${s.upscale !== 'none' ? ' ' + Math.round(s.scale * 100) + '% ' + s.upscale + ' to ' + s.output.join('x') : ''})  ${e.renderer.qualityName}   draws ${s.draws}   tris ${(s.triangles / 1e6).toFixed(2)}M\n` +
      `pos ${c.map((v) => v.toFixed(1)).join(', ')}   ${e.player.mode}   time ${(e.env.time ?? 0).toFixed(2)}h\n` +
      `${viewLine(e)}\n` +
      (e.perf ? e.perf.hudLine() + '\n' : '') +
      `click: mouse look  WASD/shift/space  E use  F fly(Q/E)  [ ] time  1-5 quality  V view  R rt  H hud`;
  }
}
