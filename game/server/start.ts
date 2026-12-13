import { fileURLToPath } from 'node:url';
import { startProduction } from './production.ts';

const port = Number(process.env.PORT ?? 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Set PORT to a valid TCP port.');
const publicOrigin = process.env.GYRO_PUBLIC_ORIGIN || (process.env.RAILWAY_PUBLIC_DOMAIN
  ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `http://127.0.0.1:${port}`);
const dist = fileURLToPath(new URL('../dist', import.meta.url));
const server = await startProduction({ port, publicOrigin, dist });
console.log(`Gyro is listening on port ${server.port} for ${publicOrigin}`);
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => { void server.close().catch(error => { console.error(error); process.exitCode = 1; }); });
}
