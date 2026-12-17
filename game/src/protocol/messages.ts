export const version = 1;
export const staleInputMs = 300;
export const heartbeatTimeoutMs = 16_000;

export type Role = 'game' | 'controller';
export type GameMode = 'maze' | 'race';
export type ControllerInput = { pitch: number; roll: number; throttle?: boolean; brake?: boolean };
type Envelope<Type extends string, Payload> = { version: 1; type: Type; payload: Payload };
export type Join = Envelope<'session.join', { role: Role; sessionId: string; game?: GameMode; gameToken?: string; rtc?: boolean }>;
export type Input = Envelope<'controller.input', ControllerInput> & { sequence: number };
export type Command = Envelope<'game.command', { action: 'reset' }>;
export type State = Envelope<'game.state', { status: 'ready' | 'playing' | 'completed'; elapsedTime: number }>;
export type Haptic = Envelope<'haptic.play', { effect: 'collision' | 'off_track' | 'brake' | 'exit' | 'reset'; intensity: number; sharpness: number }>;
export type SessionStatus = Envelope<'session.ready' | 'session.peer', { peerConnected: boolean; rtc?: boolean }>;
export type IceServer = { urls: string[]; username?: string; credential?: string };
export type RTCSignal = Envelope<'rtc.signal', { id: string; kind: 'offer' | 'answer' | 'stop'; sdp?: string; iceServers?: IceServer[] }>;
export type Probe = Envelope<'rtc.probe', { sequence: number; echo: boolean }>;
export type SessionError = Envelope<'session.error', { code: 'invalid_session' | 'role_busy' | 'invalid_message' | 'forbidden' }>;
export type Ping = Envelope<'session.ping', Record<string, never>>;
export type ClientMessage = Join | Input | Command | State | Haptic | RTCSignal | Probe;
export type ServerMessage = Input | Command | State | Haptic | SessionStatus | SessionError | Ping | RTCSignal | Probe;
export type Message = ClientMessage | ServerMessage;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function decodeMessage(raw: string): Message | undefined {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return; }
  if (!isObject(value) || value.version !== version || !isObject(value.payload)) return;
  const { type, payload, sequence } = value;
  switch (type) {
    case 'session.join': {
      const { role, sessionId, game, gameToken, rtc } = payload;
      if ((role === 'game' || role === 'controller') && typeof sessionId === 'string'
        && /^[0-9a-f]{12}$/.test(sessionId) && (game === undefined || game === 'maze' || game === 'race')
        && (gameToken === undefined || (role === 'game' && typeof gameToken === 'string' && /^[0-9a-f]{48}$/.test(gameToken)))
        && (rtc === undefined || typeof rtc === 'boolean')) {
        return { version, type, payload: { role, sessionId, ...(game === undefined ? {} : { game }),
          ...(gameToken === undefined ? {} : { gameToken }), ...(rtc === undefined ? {} : { rtc }) } };
      }
      return;
    }
    case 'controller.input': {
      const { pitch, roll, throttle, brake } = payload;
      if (finite(sequence) && Number.isSafeInteger(sequence) && sequence >= 0 && finite(pitch) && finite(roll)
        && (throttle === undefined || typeof throttle === 'boolean') && (brake === undefined || typeof brake === 'boolean')) {
        return { version, type, sequence, payload: { pitch: clamp(pitch, -1, 1), roll: clamp(roll, -1, 1),
          ...(throttle === undefined ? {} : { throttle }), ...(brake === undefined ? {} : { brake }) } };
      }
      return;
    }
    case 'game.command':
      if (payload.action === 'reset') return { version, type, payload: { action: 'reset' } };
      return;
    case 'game.state': {
      const { status, elapsedTime } = payload;
      if ((status === 'ready' || status === 'playing' || status === 'completed') && finite(elapsedTime)) {
        return { version, type, payload: { status, elapsedTime: clamp(elapsedTime, 0, 86400) } };
      }
      return;
    }
    case 'haptic.play': {
      const { effect, intensity, sharpness } = payload;
      if ((effect === 'collision' || effect === 'off_track' || effect === 'brake' || effect === 'exit' || effect === 'reset') && finite(intensity) && finite(sharpness)) {
        return { version, type, payload: { effect, intensity: clamp(intensity, 0, 1), sharpness: clamp(sharpness, 0, 1) } };
      }
      return;
    }
    case 'session.ready':
    case 'session.peer':
      if (typeof payload.peerConnected === 'boolean') return { version, type, payload: { peerConnected: payload.peerConnected,
        ...(payload.rtc === true ? { rtc: true } : {}) } };
      return;
    case 'rtc.signal': {
      const { id, kind, sdp, iceServers } = payload;
      if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return;
      if (kind === 'stop') return { version, type, payload: { id, kind } };
      if ((kind !== 'offer' && kind !== 'answer') || typeof sdp !== 'string' || !sdp.startsWith('v=0')
        || sdp.length > 12_000 || !/^m=application /m.test(sdp) || /^m=(?!application )/m.test(sdp)
        || (iceServers !== undefined && (kind !== 'offer' || !validIceServers(iceServers)))) return;
      return { version, type, payload: { id, kind, sdp, ...(iceServers === undefined ? {} : { iceServers }) } };
    }
    case 'rtc.probe':
      if (typeof payload.echo === 'boolean' && finite(payload.sequence)
        && Number.isSafeInteger(payload.sequence) && payload.sequence >= 0) {
        return { version, type, payload: { sequence: payload.sequence, echo: payload.echo } };
      }
      return;
    case 'session.error': {
      const { code } = payload;
      if (code === 'invalid_session' || code === 'role_busy' || code === 'invalid_message' || code === 'forbidden') {
        return { version, type, payload: { code } };
      }
      return;
    }
    case 'session.ping':
      return { version, type, payload: {} };
  }
}

export function validIceServers(value: unknown): value is IceServer[] {
  return Array.isArray(value) && value.length <= 4 && value.every(server =>
    isObject(server) && Array.isArray(server.urls) && server.urls.length > 0 && server.urls.length <= 4
    && server.urls.every(url => typeof url === 'string' && /^(stun|stuns|turn|turns):\S+$/.test(url) && url.length <= 256)
    && (server.username === undefined || (typeof server.username === 'string' && server.username.length <= 256))
    && (server.credential === undefined || (typeof server.credential === 'string' && server.credential.length <= 256)));
}
