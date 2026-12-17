import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import QRCode from 'qrcode';
import { version } from '../src/protocol/messages.ts';
import { attachRelay } from './relay.ts';
import { iceServers } from './ice.ts';

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
};

function reply(response: ServerResponse, status: number, body: string) {
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end(body);
}

export async function startProduction({ port, publicOrigin, dist }: { port: number; publicOrigin: string; dist: string }) {
  const origin = new URL(publicOrigin);
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password
      || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('GYRO_PUBLIC_ORIGIN must be an HTTP(S) origin with no path or credentials.');
  }
  const socketUrl = new URL('/socket', origin);
  socketUrl.protocol = origin.protocol === 'https:' ? 'wss:' : 'ws:';
  const address = socketUrl.href;
  const directory = resolve(dist);
  if (!(await stat(resolve(directory, 'index.html'))).isFile()) throw new Error('Run npm run build before launching.');
  const http = createServer((request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    void (async () => {
      if (request.method !== 'GET' && request.method !== 'HEAD') return reply(response, 405, 'Method not allowed');
      let path: string;
      try { path = decodeURIComponent((request.url ?? '/').split('?')[0]); }
      catch { return reply(response, 400, 'Invalid URL'); }

      if (path === '/health') return reply(response, 200, 'ok');
      if (path === '/api/pairing') {
        if (request.method !== 'GET') return reply(response, 405, 'Method not allowed');
        if ((request.headers.origin && request.headers.origin !== origin.origin)
            || request.headers['sec-fetch-site'] === 'cross-site') {
          return reply(response, 403, 'Pairing must be opened from the game');
        }
        const pairing = relay.createPairing();
        if (!pairing) {
          response.setHeader('Retry-After', '10');
          return reply(response, 503, 'Pairing is temporarily at capacity');
        }
        const { sessionId, gameToken } = pairing;
        const qr = await QRCode.toDataURL(JSON.stringify({ version, address, sessionId }),
          { margin: 4, width: 280, color: { dark: '#20251d', light: '#e9eddc' } });
        response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        return response.end(JSON.stringify({ version, address, gameAddress: address, sessionId, gameToken, qr,
          ...(new URL(request.url ?? '/', origin).searchParams.has('rtc') ? { iceServers: iceServers() } : {}) }));
      }

      const relative = path === '/' || path === '/race' || path === '/race/' ? '/index.html' : path;
      const file = resolve(directory, '.' + relative);
      if (!path.startsWith('/') || !file.startsWith(directory + sep) || path.includes('\0')) {
        return reply(response, 404, 'Not found');
      }
      const metadata = await stat(file).catch(() => undefined);
      if (!metadata?.isFile()) return reply(response, 404, 'Not found');
      const cache = relative.startsWith('/assets/') && /-[\w-]{8}\.[\w]+$/.test(relative)
        ? 'public, max-age=31536000, immutable' : 'no-cache';
      response.writeHead(200, {
        'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream',
        'Content-Length': metadata.size,
        'Cache-Control': cache,
      });
      if (request.method === 'HEAD') return response.end();
      createReadStream(file).on('error', () => response.destroy()).pipe(response);
    })().catch(error => {
      console.error('Production request failed:', error instanceof Error ? error.message : error);
      if (response.headersSent) response.destroy();
      else reply(response, 500, 'Server error');
    });
  });
  const relay = attachRelay(http, { webOrigin: origin.origin, hosted: true });
  try {
    await new Promise<void>((ready, reject) => {
      http.once('error', reject);
      http.listen(port, '0.0.0.0', ready);
    });
  } catch (error) {
    await relay.close();
    throw error;
  }
  const binding = http.address();
  if (!binding || typeof binding === 'string') throw new Error('Production server address unavailable');
  return {
    port: binding.port,
    async close() {
      await relay.close();
      await new Promise<void>((done, reject) => http.close(error => error ? reject(error) : done()));
    },
  };
}
