const emit = (type, detail) => window.dispatchEvent(new CustomEvent(type, { detail }));

export function settled(e) {
  const r = e.renderer, t = e.textures, a = e.assets;
  return !!e.ready && !e.failed && !t.busy && !(a.loading > 0) && !a.lodJobs?.size && !r.images?.busy && !r.pipelinesPending?.() && !r.impostorQueue?.length && !r.impostorBaking
    && !r.pendingQuality && !r.pendingFeatures && !(e.streams || []).some((s) => s.enabled && !s.settled);
}

export class Hud {
  constructor() { this.visible = false; this.shown = false; this.loaded = false; this.t = 0; this.phase = ''; }
  toggle() {}
  loading(text) { this.phase = text; emit('motor:progress', { phase: text, ...(this.e ? this.counts() : {}) }); }
  counts(e = this.e) {
    const t = e?.textures, p = e?.pack || this.pack, bytes = p ? p.loaded : 0, bytesTotal = p ? p.total : 0;
    const textures = t ? t.done : 0, texturesTotal = t ? t.done + t.pending : 0;
    const f = (a, b) => (b ? Math.min(1, a / b) : 1), progress = 0.6 * f(bytes, bytesTotal) + 0.2 * (e?.ready ? 1 : 0) + 0.2 * (e?.ready ? f(textures, texturesTotal) : 0);
    return { progress, bytes, bytesTotal, textures, texturesTotal };
  }
  error(text) { emit('motor:error', { message: text }); }
  update(e) {
    this.e = e;
    if (this.loaded || e.failed) return;
    const done = settled(e);
    if (!this.shown && (done || (e.frames > 2 && !e.textures.loading))) { this.shown = true; performance.mark('motor:shown'); emit('motor:shown', {}); }
    if (done) { this.loaded = true; performance.mark('motor:loaded'); emit('motor:loaded', {}); return; }
    if (performance.now() - this.t > 100) { this.t = performance.now(); emit('motor:progress', { phase: 'content', ...this.counts(e) }); }
  }
}
