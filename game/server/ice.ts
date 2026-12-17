import { createHmac, randomBytes } from 'node:crypto';
import { validIceServers, type IceServer } from '../src/protocol/messages.ts';

export function iceServers(): IceServer[] {
  const urls = (value?: string) => value?.split(',').map(url => url.trim()).filter(Boolean) ?? [];
  const stun = urls(process.env.GYRO_STUN_URLS);
  const turn = urls(process.env.GYRO_TURN_URLS);
  const secret = process.env.GYRO_TURN_SECRET;
  const servers: IceServer[] = stun.length ? [{ urls: stun }] : [];
  if (turn.length && secret) {
    const username = `${Math.floor(Date.now() / 1000) + 3600}:${randomBytes(8).toString('hex')}`;
    servers.push({ urls: turn, username, credential: createHmac('sha1', secret).update(username).digest('base64') });
  }
  return validIceServers(servers) ? servers : [];
}
