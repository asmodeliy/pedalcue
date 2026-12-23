// npm run demo: builds the site and serves it at http://127.0.0.1:8055.
import { readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { buildSite, out } from './site.mjs';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const port = Number(process.env.PORT || 8055);
buildSite();
http.createServer((req, res) => {
  const name = path.normalize(decodeURIComponent(req.url.split('?')[0])).replace(/\/$/, '/index.html');
  try {
    const body = readFileSync(path.join(out, name));
    const type = TYPES[path.extname(name)];
    res.writeHead(200, { 'content-type': type ? `${type}; charset=utf-8` : 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}`));
