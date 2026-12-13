import { networkInterfaces } from 'node:os';
import QRCode from 'qrcode';
import { createServer, preview, type Plugin, type ViteDevServer } from 'vite';
import { isPrivateLanIPv4, startRelay } from './relay.ts';
import { version } from '../src/protocol/messages.ts';

function portFromEnv(value: string | undefined, fallback: number) {
  const port = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Ports must be between 1024 and 65535.');
  return port;
}

function lanHost() {
  const override = process.env.GYRO_LAN_HOST?.trim();
  if (override) {
    if (!isPrivateLanIPv4(override)) {
      throw new Error('GYRO_LAN_HOST must be the Mac’s non-loopback LAN IPv4 address.');
    }
    return override;
  }
  const candidates = Object.entries(networkInterfaces()).flatMap(([name, entries]) =>
    (entries ?? []).filter(entry => entry.family === 'IPv4' && !entry.internal
      && isPrivateLanIPv4(entry.address))
      .map(entry => ({ name, address: entry.address })));
  return candidates.find(entry => entry.name === 'en0')?.address
    ?? candidates.find(entry => /^en\d+$/.test(entry.name))?.address
    ?? candidates[0]?.address;
}

const webPort = portFromEnv(process.env.GYRO_WEB_PORT, 5173);
const relayPort = portFromEnv(process.env.GYRO_RELAY_PORT, 8787);
const webOrigin = `http://127.0.0.1:${webPort}`;
const host = lanHost();
const address = host ? `ws://${host}:${relayPort}/socket` : null;
const relay = await startRelay({ port: relayPort, webOrigin });
const gameAddress = `ws://127.0.0.1:${relayPort}/socket`;
let cached: { sessionId: string; qr: Promise<string> } | undefined;

const pairingPlugin: Plugin = {
  name: 'gyro-pairing',
  configureServer: server => attachPairing(server.middlewares),
  configurePreviewServer: server => attachPairing(server.middlewares),
};

function attachPairing(middleware: ViteDevServer['middlewares']) {
  middleware.use('/api/pairing', async (request, response) => {
    if (request.method !== 'GET' || request.headers.host !== `127.0.0.1:${webPort}`
      || (request.headers.origin && request.headers.origin !== webOrigin)) {
      response.writeHead(403).end();
      return;
    }
    const sessionId = relay.sessionId();
    try {
      if (address && cached?.sessionId !== sessionId) {
        cached = { sessionId, qr: QRCode.toDataURL(JSON.stringify({ version, address, sessionId }),
          { margin: 4, width: 280, color: { dark: '#20251d', light: '#e9eddc' } }) };
      }
      const qr = cached ? await cached.qr : null;
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ version, address, gameAddress, sessionId, qr }));
    } catch {
      cached = undefined;
      if (!response.headersSent) response.writeHead(500);
      response.end();
    }
  });
}

const options = { host: '127.0.0.1', port: webPort, strictPort: true };
try {
  if (process.argv.includes('--preview')) {
    await preview({ preview: options, plugins: [pairingPlugin] });
  } else {
    const server = await createServer({ server: options, plugins: [pairingPlugin] });
    await server.listen();
  }
} catch (error) {
  await relay.close();
  throw error;
}
console.log(`Gyro game: ${webOrigin}\nController relay: ${address ?? 'LAN address unavailable. Set GYRO_LAN_HOST.'}`);
