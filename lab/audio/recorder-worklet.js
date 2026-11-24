class Recorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false;
    this.port.onmessage = ({ data }) => { if (data.start !== undefined) { this.from = data.start; this.on = true; } if (data.stop) this.on = false; };
  }
  process(inputs) {
    const inp = inputs[0];
    if (this.on && inp && inp.length) {
      const frame = currentFrame;
      if (frame + 128 > this.from) this.port.postMessage({ frame, l: inp[0].slice(), r: (inp[1] || inp[0]).slice() });
    }
    return true;
  }
}
registerProcessor('motor-record', Recorder);
