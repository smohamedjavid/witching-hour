// Local dev server. Node built-ins only. Serves public/ and mounts every api/*.js handler,
// so `npm run dev` works with no Vercel account.
//   with a key:    set -a; . /path/to/your.env; set +a; node server.mjs
//   without a key: node server.mjs   (falls back to the public GeckoTerminal API, slower, 180 days)

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 8801;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function securityHeaders(res) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function decorate(req, res, url) {
  req.query = Object.fromEntries(url.searchParams);
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (obj) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
  };
}

async function serveStatic(pathname, res) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  if (!extname(rel)) rel += '.html'; // /methods -> methods.html, like cleanUrls on Vercel
  const file = normalize(join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + '/') && file !== PUBLIC) {
    res.statusCode = 403;
    return res.end('Forbidden');
  }
  try {
    const s = await stat(file);
    if (!s.isFile()) throw new Error('not a file');
    const body = await readFile(file);
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME[extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', file.endsWith('.woff2') ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.end(body);
  } catch {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('Not found');
  }
}

const server = http.createServer(async (req, res) => {
  securityHeaders(res);
  const url = new URL(req.url, 'http://localhost');
  try {
    const m = /^\/api\/([a-z0-9_-]+)$/i.exec(url.pathname);
    if (m) {
      const file = resolve(ROOT, 'api', m[1] + '.js');
      let mod;
      try {
        mod = await import(pathToFileURL(file).href);
      } catch {
        res.statusCode = 404;
        return res.end(JSON.stringify({ error: 'not_found', message: 'No such endpoint.' }));
      }
      decorate(req, res, url);
      return await mod.default(req, res);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      return res.end('Method not allowed');
    }
    return await serveStatic(url.pathname, res);
  } catch (e) {
    console.error('request failed:', e?.message || e);
    if (!res.headersSent) res.statusCode = 500;
    res.end('Server error');
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`Port ${PORT} is already in use. Stop the other program, or run with another port: PORT=8802 node server.mjs`);
  else console.error('Server error:', e.message);
  process.exit(1);
});

server.listen(PORT, () => {
  const mode = process.env.COINGECKO_API_KEY ? 'CoinGecko API (key set)' : 'public GeckoTerminal API (no key: slower, about 180 days of history)';
  console.log(`Witching Hour on http://localhost:${PORT}  using ${mode}`);
});
