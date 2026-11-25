import { warn } from '../core/validate.js';

export const PATH_TRACE_KEYS = ['samples', 'bounces', 'clamp', 'denoise', 'emissive', 'sky'];
const PATH_TRACE_DEFAULTS = { samples: 256 };

export function pathTraceOf(v, prev) {
  if (!v) return false;
  const old = typeof prev === 'object' && prev ? prev : {};
  if (v === true) return { ...PATH_TRACE_DEFAULTS, ...old };
  if (typeof v !== 'object') { warn(`rendering.pathTrace: use true, false or { ${PATH_TRACE_KEYS.join(', ')} }`); return prev ?? false; }
  for (const k of Object.keys(v)) if (!PATH_TRACE_KEYS.includes(k)) warn(`rendering.pathTrace: unknown key "${k}" (use ${PATH_TRACE_KEYS.join(', ')})`);
  return { ...PATH_TRACE_DEFAULTS, ...old, ...v };
}

export const pathTraceMode = {
  pathTraceTop() {
    const o = this.features.pathTrace;
    if (!o || this.ptView) {
      if (this.ptTopOn && this.rt?.pt) this.rt.pt.target = 0;
      this.ptTopOn = false;
      return false;
    }
    if (!this.rt) { this.rayTracer(); return false; }
    const pt = this.rt.ptState();
    for (const k of ['bounces', 'clamp', 'denoise', 'emissive', 'sky']) if (o[k] !== undefined && pt[k] !== o[k]) pt[k] = o[k];
    pt.target = Math.max(1, Math.round(o.samples || PATH_TRACE_DEFAULTS.samples));
    this.ptTopOn = true;
    return true;
  },

  pathTraceSettle() {
    const o = this.features.pathTrace || {}, pt = this.rt?.pt;
    return Math.ceil(Math.max(1, o.samples || PATH_TRACE_DEFAULTS.samples) * (pt?.bands || 16) / (pt?.perFrame || 2)) + 4;
  },
};
