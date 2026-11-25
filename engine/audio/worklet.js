import { dynamics } from './dynamics.js';

class MotorDynamics extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.opts = options.processorOptions || {};
    this.make();
    this.n = 0;
    this.port.onmessage = ({ data }) => { this.opts = { ...this.opts, ...data }; this.make(); };
  }
  make() {
    this.dyn = dynamics({ ...this.opts, channels: this.opts.channels || 2 }, sampleRate);
    this.cap = this.opts.ceiling !== undefined && this.opts.ceiling !== null ? Math.pow(10, this.opts.ceiling / 20) : 0;
  }
  process(inputs, outputs) {
    const main = inputs[0], out = outputs[0];
    if (!main || !main.length) return true;
    let side = inputs[1] && inputs[1].length ? inputs[1] : null;
    if (!side && this.opts.sidechain) {
      if (!this.silent || this.silent[0].length !== out[0].length) this.silent = [new Float32Array(out[0].length)];
      side = this.silent;
    }
    const ins = out.map((_, c) => main[Math.min(c, main.length - 1)]);
    const len = out[0].length;
    for (let i = 0; i < len; i++) this.dyn.frame(ins, out, i, side);
    if (this.cap) for (const c of out) for (let i = 0; i < len; i++) c[i] = Math.max(-this.cap, Math.min(this.cap, c[i]));
    if ((this.n++ & 15) === 0) this.port.postMessage({ reduction: this.dyn.state.reduction });
    return true;
  }
}

registerProcessor('motor-dynamics', MotorDynamics);
