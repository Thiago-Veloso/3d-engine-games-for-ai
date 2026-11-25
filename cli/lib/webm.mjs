const uint = (v) => { const b = []; do { b.unshift(v % 256); v = Math.floor(v / 256); } while (v > 0); return Buffer.from(b); };
const idBytes = (id) => uint(id);
function size(n) { const b = Buffer.alloc(8); b[0] = 1; for (let i = 7, v = n; i > 0; i--, v = Math.floor(v / 256)) b[i] = v % 256; return b; }
const el = (id, ...body) => { const d = Buffer.concat(body.map((x) => (Buffer.isBuffer(x) ? x : Buffer.from(x)))); return Buffer.concat([idBytes(id), size(d.length), d]); };
const u = (id, v) => el(id, uint(v));
const str = (id, s) => el(id, Buffer.from(s, 'utf8'));
const f64 = (id, v) => { const b = Buffer.alloc(8); b.writeDoubleBE(v); return el(id, b); };

export function muxWebm({ codec, width, height, fps, frames, data }) {
  const ms = (t) => Math.round(t / 1000), clusters = [];
  let off = 0, cur = null;
  for (const f of frames) {
    const t = ms(f.t);
    if (!cur || f.key || t - cur.t > 30000) { cur = { t, blocks: [] }; clusters.push(cur); }
    const head = Buffer.alloc(4); head[0] = 0x81; head.writeInt16BE(t - cur.t, 1); head[3] = f.key ? 0x80 : 0;
    cur.blocks.push(el(0xa3, head, data.subarray(off, off + f.n)));
    off += f.n;
  }
  const last = frames.length ? ms(frames[frames.length - 1].t) + 1000 / fps : 0;
  const header = el(0x1a45dfa3, u(0x4286, 1), u(0x42f7, 1), u(0x42f2, 4), u(0x42f3, 8), str(0x4282, 'webm'), u(0x4287, 4), u(0x4285, 2));
  const info = el(0x1549a966, u(0x2ad7b1, 1000000), str(0x4d80, 'motor'), str(0x5741, 'motor record'), f64(0x4489, last));
  const tracks = el(0x1654ae6b, el(0xae, u(0xd7, 1), u(0x73c5, 1), u(0x83, 1), u(0x9c, 0), str(0x86, codec), u(0x23e383, Math.round(1e9 / fps)), el(0xe0, u(0xb0, width), u(0xba, height))));
  const body = [info, tracks, ...clusters.map((c) => el(0x1f43b675, u(0xe7, c.t), ...c.blocks))];
  return Buffer.concat([header, el(0x18538067, ...body)]);
}

export const player = (file, fps) => `<!doctype html><meta charset="utf-8"><title>${file}</title>
<style>body{margin:0;background:#111;color:#ddd;font:13px system-ui}video{display:block;max-width:100vw;max-height:calc(100vh - 34px);margin:auto;image-rendering:pixelated}div{padding:8px;text-align:center}button{margin:0 3px}</style>
<video src="${file}" autoplay loop muted playsinline></video>
<div><button data-r="1">1x</button><button data-r="0.5">0.5x</button><button data-r="0.25">0.25x</button><button data-r="0.1">0.1x</button> <button id="p">pause</button> , . step a frame <span id="t"></span></div>
<script>
const v = document.querySelector('video'), t = document.getElementById('t'), fps = ${fps};
document.querySelectorAll('[data-r]').forEach((b) => (b.onclick = () => (v.playbackRate = Number(b.dataset.r))));
document.getElementById('p').onclick = () => (v.paused ? v.play() : v.pause());
addEventListener('keydown', (e) => { if (e.key === ' ') v.paused ? v.play() : v.pause(); if (e.key === ',' || e.key === '.') { v.pause(); v.currentTime = Math.max(0, v.currentTime + (e.key === '.' ? 1 : -1) / fps); } });
setInterval(() => (t.textContent = ' frame ' + Math.round(v.currentTime * fps) + '  ' + v.currentTime.toFixed(3) + ' s  ' + v.playbackRate + 'x'), 100);
</script>`;
