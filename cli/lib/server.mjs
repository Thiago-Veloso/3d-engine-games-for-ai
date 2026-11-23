// Static file server for the engine. Zero dependencies.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.wgsl': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.bin': 'application/octet-stream', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.ktx2': 'image/ktx2',
  '.hdr': 'application/octet-stream', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
};

/** Starts a static server on `root`. Port 0 picks a free port. Resolves to { server, port, url }. */
// `publicGame`: serve only what the player needs to run that one game (no docs, agents, tasks, memory, CLI).
export function startServer(root, port = 0, { quiet = true, publicGame = null } = {}) {
  const allow = publicGame && [
    /^\/index\.html$/, /^\/engine\/.+\.js$/, /^\/tools\/.+\.js$/,
    new RegExp(`^/games/${publicGame}/(game\\.js|assets/[^/]+\\.js|textures/[^/]+\\.js|media/.+)$`),
  ];
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    if (p.split('/').some((seg) => seg.startsWith('.'))) { res.writeHead(404); return res.end('not found'); } // never serve .git, .claude, dotfiles
    if (allow && !allow.some((re) => re.test(p))) { res.writeHead(404); return res.end('not found'); }
    const file = path.join(root, path.normalize(p));
    if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
      if (!quiet) console.log(req.method, p);
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => {
    const actual = server.address().port;
    resolve({ server, port: actual, url: `http://127.0.0.1:${actual}` });
  }));
}
