import { biquadCoefficients } from './filters.js';
import { shaperCurve } from './dynamics.js';
import * as IR from './ir.js';

export function limiterOptions({ ceiling = -1, release = 0.08, lookahead = 0.003 } = {}) {
  return { ceiling, attack: lookahead / 3 || 0.0005, release, lookahead };
}

export function resample(c, from, to) {
  if (from === to) return c;
  const n = Math.round((c.length * to) / from), o = new Float32Array(n), k = from / to;
  for (let i = 0; i < n; i++) { const x = i * k, j = Math.floor(x), u = x - j; o[i] = (c[j] || 0) + ((c[j + 1] || 0) - (c[j] || 0)) * u; }
  return o;
}

export function impulse(ctx, ir) {
  const sr = ctx.sampleRate;
  let chs, rate = sr;
  if (ir instanceof AudioBuffer) return ir;
  if (Array.isArray(ir) || ir instanceof Float32Array) { chs = Array.isArray(ir) ? ir : [ir]; rate = 48000; }
  else if (ir.channels) { chs = ir.channels; rate = ir.sampleRate || 48000; }
  else if (ir.room) chs = IR.room({ ...ir.room, sr });
  else if (ir.tail) chs = IR.tail({ ...ir.tail, sr });
  else if (ir.taps) chs = IR.taps(ir.taps, { sr });
  else throw new Error('reverb ir: channels, { channels, sampleRate }, { room }, { tail } or { taps }');
  chs = chs.map((c) => resample(c, rate, sr));
  const b = new AudioBuffer({ length: chs[0].length, numberOfChannels: chs.length, sampleRate: sr });
  chs.forEach((c, i) => b.copyToChannel(c, i));
  return b;
}

function iir(ctx, type, f, q, g) {
  const [b0, b1, b2, a1, a2] = biquadCoefficients(type, f, q, g, ctx.sampleRate);
  return new IIRFilterNode(ctx, { feedforward: [b0, b1, b2], feedback: [1, a1, a2] });
}

function series(nodes) { for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]); return { input: nodes[0], output: nodes[nodes.length - 1] }; }

function wetDry(ctx, input, wetNode, wetOut, wet, dry) {
  const out = new GainNode(ctx), d = new GainNode(ctx, { gain: dry }), w = new GainNode(ctx, { gain: wet });
  input.connect(d).connect(out);
  input.connect(wetNode); wetOut.connect(w).connect(out);
  return { output: out, wet: w, dry: d };
}

export function effectNode(ctx, e, audio) {
  const input = new GainNode(ctx);
  switch (e.type) {
    case 'gain': input.gain.value = Math.pow(10, (e.db || 0) / 20); return { input, output: input, params: { gain: input.gain } };
    case 'eq': {
      const bands = (e.bands || []).map(([t, f, q = 0.707, g = 0]) => iir(ctx, t, f, q, g));
      const s = series([input, ...bands]);
      return { input, output: s.output };
    }
    case 'compressor': case 'limiter': {
      const opts = e.type === 'limiter' ? limiterOptions(e) : e;
      if (audio?.worklet) {
        const node = new AudioWorkletNode(ctx, 'motor-dynamics', { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { ...opts, channels: 2 } });
        const fx = { input, output: node, node, reduction: 0 };
        node.port.onmessage = ({ data }) => { fx.reduction = data.reduction; };
        input.connect(node, 0, 0);
        fx.sidechain = (src) => { node.port.postMessage({ sidechain: true }); src.connect(node, 0, 1); };
        return fx;
      }
      const c = new DynamicsCompressorNode(ctx, { threshold: e.type === 'limiter' ? e.ceiling ?? -1 : e.threshold ?? -18, ratio: e.type === 'limiter' ? 20 : Math.min(20, e.ratio ?? 4), knee: e.knee ?? (e.type === 'limiter' ? 0 : 6), attack: opts.attack ?? 0.005, release: opts.release ?? 0.12 });
      const mk = new GainNode(ctx, { gain: Math.pow(10, (e.makeup || 0) / 20) });
      input.connect(c).connect(mk);
      return { input, output: mk, fallback: true };
    }
    case 'saturate': {
      const ws = new WaveShaperNode(ctx, { curve: shaperCurve(e.curve || 'tanh', e.drive ?? 6, e.bias || 0, 4096, e.mix ?? 1), oversample: (e.oversample ?? 4) >= 4 ? '4x' : (e.oversample ?? 4) >= 2 ? '2x' : 'none' });
      const R = Math.exp((-2 * Math.PI * 8) / ctx.sampleRate), dc = new IIRFilterNode(ctx, { feedforward: [1, -1], feedback: [1, -R] });
      input.connect(ws).connect(dc);
      return { input, output: dc };
    }
    case 'delay': {
      const t = e.time ?? 0.25, d = new DelayNode(ctx, { maxDelayTime: Math.max(1, t * 2), delayTime: t });
      const fb = new GainNode(ctx, { gain: e.feedback ?? 0.35 }), lp = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: e.tone ?? 6000, Q: -3.0103 });
      d.connect(lp).connect(fb).connect(d);
      const wd = wetDry(ctx, input, d, d, e.mix ?? 0.3, 1);
      return { input, output: wd.output, params: { time: d.delayTime, feedback: fb.gain, mix: wd.wet.gain } };
    }
    case 'reverb': {
      const conv = new ConvolverNode(ctx, { disableNormalization: true });
      conv.buffer = impulse(ctx, e.ir);
      let head = conv;
      if (e.predelay) { const pd = new DelayNode(ctx, { maxDelayTime: Math.max(1, e.predelay), delayTime: e.predelay }); pd.connect(conv); head = pd; }
      const wd = wetDry(ctx, input, head, conv, e.wet ?? 0.3, e.dry ?? 1);
      return { input, output: wd.output, params: { wet: wd.wet.gain, dry: wd.dry.gain } };
    }
    default: throw new Error(`unknown effect "${e.type}": gain, eq, compressor, limiter, saturate, delay, reverb`);
  }
}

export function buildChain(ctx, chain = [], audio) {
  const input = new GainNode(ctx), effects = chain.map((e) => effectNode(ctx, e, audio));
  let last = input;
  for (const f of effects) { last.connect(f.input); last = f.output; }
  const output = new GainNode(ctx);
  last.connect(output);
  return { input, output, effects };
}
