import { Transform } from 'node:stream';

export function link({ mbit = 10, latency = 40 } = {}) {
  const rate = mbit * 125;
  let free = 0;
  const pace = (n) => {
    const now = performance.now(), start = Math.max(now, free);
    free = start + n / rate;
    return new Promise((r) => setTimeout(r, Math.max(0, free - now)));
  };
  return {
    stream: () => {
      let first = true;
      return new Transform({
        transform(chunk, enc, done) {
          const wait = first ? new Promise((r) => setTimeout(r, latency)) : Promise.resolve();
          first = false;
          wait.then(() => pace(chunk.length)).then(() => done(null, chunk));
        },
      });
    },
    delay: () => new Promise((r) => setTimeout(r, latency)),
  };
}
