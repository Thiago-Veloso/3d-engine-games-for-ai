import http from 'node:http';
import https from 'node:https';
import fsTls from 'node:fs';
import fs from 'node:fs';
import path from 'node:path';
import { saveUpload } from './rec.mjs';

export const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.wgsl': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.bin': 'application/octet-stream', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.ktx2': 'image/ktx2',
  '.hdr': 'application/octet-stream', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.webm': 'audio/webm', '.avif': 'image/avif', '.gif': 'image/gif',
};

export function startServer(root, port = 0, { quiet = true, publicGame = null, routes = null, revalidate = false, onRequest = null, onServe = null, link = null, recDir = null } = {}) {
  const allow = publicGame && [
    /^\/index\.html$/, /^\/engine\/.+\.js$/, /^\/tools\/.+\.js$/,
    new RegExp(`^/games/${publicGame}/((?!tasks/|memory/)[\\w/-]+\\.js|media/.+)$`),
  ];
  const tls = process.env.MOTOR_TLS_KEY && process.env.MOTOR_TLS_CERT ? { key: fsTls.readFileSync(process.env.MOTOR_TLS_KEY), cert: fsTls.readFileSync(process.env.MOTOR_TLS_CERT) } : null;
  const server = (tls ? https.createServer.bind(https, tls) : http.createServer)((req, res) => {
    let p;
    try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); res.end('bad url'); return; }
    if (onRequest) onRequest(p);
    if (routes && !publicGame && routes(req, res, p)) return;
    if (req.method === 'POST' && p === '/__rec' && !publicGame) { const d = recDir || process.env.MOTOR_REC_DIR || path.join(root, 'out', 'rec'); return saveUpload(req, res, path.resolve(d)); }
    if (req.method === 'POST' && p === '/__bench' && !publicGame) {
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 1e6) req.destroy(); });
      req.on('end', () => {
        try {
          const r = JSON.parse(body), dir = path.join(root, 'out', 'bench'); fs.mkdirSync(dir, { recursive: true });
          const ua = /Safari/.test(r.userAgent) && !/Chrome/.test(r.userAgent) ? 'safari' : /Firefox/.test(r.userAgent) ? 'firefox' : /Edg/.test(r.userAgent) ? 'edge' : 'chrome';
          fs.writeFileSync(path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${ua}-${r.game}-${r.quality}.json`), JSON.stringify(r, null, 2));
          res.writeHead(200); res.end('ok');
        } catch { res.writeHead(400); res.end(); }
      });
      return;
    }
    if (p.endsWith('/')) p += 'index.html';
    if (p.split('/').some((seg) => seg.startsWith('.'))) { res.writeHead(404); return res.end('not found'); }
    if (allow && !allow.some((re) => re.test(p))) { res.writeHead(404); return res.end('not found'); }
    const file = path.join(root, path.normalize(p));
    if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); return res.end('not found'); }
      const tag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
      if (revalidate && req.headers['if-none-match'] === tag) { const end = () => { res.writeHead(304, { ETag: tag, 'Cache-Control': 'no-cache' }); res.end(); }; return link ? link.delay().then(end) : end(); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', ...(revalidate ? { 'Cache-Control': 'no-cache', ETag: tag } : { 'Cache-Control': 'no-store' }) });
      if (link) fs.createReadStream(file).pipe(link.stream()).pipe(res); else fs.createReadStream(file).pipe(res);
      if (onServe) onServe(p, st.size);
      if (!quiet) console.log(req.method, p);
    });
  });
  return new Promise((resolve, reject) => server.once('error', reject).listen(port, process.env.MOTOR_HOST || '127.0.0.1', () => {
    const actual = server.address().port;
    resolve({ server, port: actual, url: `http://127.0.0.1:${actual}` });
  }));
}
