import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { MIME } from '../server.mjs';

const HASHED = /\.[0-9a-z]{10}\.[a-z0-9]+$/;

export function startStatic(dir, port = 0, { onServe = null, compress = true, link = null } = {}) {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    let p;
    try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end(); }
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(root, path.normalize(p));
    if (!file.startsWith(root) || p.split('/').some((s) => s.startsWith('.'))) { res.writeHead(404); return res.end(); }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); return res.end('not found'); }
      const accept = String(req.headers['accept-encoding'] || '');
      let send = file, encoding = null, size = st.size;
      for (const [enc, ext] of compress ? [['br', '.br'], ['gzip', '.gz']] : []) {
        if (!accept.includes(enc) || !fs.existsSync(file + ext)) continue;
        send = file + ext; encoding = enc; size = fs.statSync(send).size; break;
      }
      const tag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
      const cache = HASHED.test(p) ? 'public, max-age=31536000, immutable' : 'no-cache';
      if (req.headers['if-none-match'] === tag) { onServe?.(p, 0); const end = () => { res.writeHead(304, { ETag: tag, 'Cache-Control': cache }); res.end(); }; return link ? link.delay().then(end) : end(); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': size, 'Cache-Control': cache, ETag: tag,
        Vary: 'Accept-Encoding', ...(encoding ? { 'Content-Encoding': encoding } : {}) });
      if (link) fs.createReadStream(send).pipe(link.stream()).pipe(res); else fs.createReadStream(send).pipe(res);
      onServe?.(p, size);
    });
  });
  return new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', () => {
    const actual = server.address().port;
    resolve({ server, port: actual, url: `http://127.0.0.1:${actual}` });
  }));
}
