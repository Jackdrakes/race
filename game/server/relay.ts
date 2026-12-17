import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { isIPv4 } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import { decodeMessage, type GameMode, type Role, type ServerMessage, type SessionError, type State, version } from '../src/protocol/messages.ts';

export function isPrivateLanIPv4(address: string) {
  if (!isIPv4(address)) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
    || (a === 169 && b === 254);
}

type RelayOptions = { webOrigin: string; idleMs?: number; heartbeatMs?: number; hosted?: boolean };
type Peer = { socket: WebSocket; alive: boolean; role?: Role; game: GameMode; sequence: number; rtc?: boolean };
type Session = {
  id: string;
  gameToken?: string;
  controller?: Peer;
  games: Partial<Record<GameMode, Peer>>;
  states: Partial<Record<GameMode, State>>;
  expiration?: ReturnType<typeof setTimeout>;
};

export function attachRelay(http: Server, { webOrigin, idleMs = 600_000, heartbeatMs = 5000, hosted = false }: RelayOptions) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16384, perMessageDeflate: false });
  const sessions = new Map<string, Session>();
  const peers = new Set<Peer>();
  const maxSessions = 128;
  const maxPeers = hosted ? maxSessions * 3 + 20 : 20;

  function createSession() {
    let id: string;
    do { id = randomBytes(6).toString('hex'); } while (sessions.has(id));
    const session: Session = { id, games: {}, states: {}, gameToken: hosted ? randomBytes(24).toString('hex') : undefined };
    sessions.set(id, session);
    return session;
  }

  let localSession = hosted ? undefined : createSession();

  function expireWhenEmpty(session: Session, delay = idleMs) {
    clearTimeout(session.expiration);
    if (session.controller || session.games.maze || session.games.race) return;
    session.expiration = setTimeout(() => {
      sessions.delete(session.id);
      if (session === localSession) localSession = createSession();
    }, delay);
    session.expiration.unref();
  }

  const send = (peer: Peer | undefined, message: ServerMessage) => {
    if (peer?.socket.readyState === WebSocket.OPEN && peer.socket.bufferedAmount < 8192) {
      if (message.type !== 'controller.input' || peer.socket.bufferedAmount === 0) {
        peer.socket.send(JSON.stringify(message));
      }
    }
  };
  const fail = (peer: Peer, code: SessionError['payload']['code']) => {
    send(peer, { version, type: 'session.error', payload: { code } });
    peer.socket.close(1008, code);
  };
  const matchingController = ({ controller }: Session, game: GameMode) => controller?.game === game ? controller : undefined;
  const peerStatus = (peer: Peer | undefined, other?: Peer, type: 'session.ready' | 'session.peer' = 'session.peer') =>
    send(peer, { version, type, payload: { peerConnected: !!other, ...(peer?.rtc && other?.rtc ? { rtc: true } : {}) } });
  http.on('upgrade', (request, socket, head) => {
    const address = request.socket.remoteAddress ?? '';
    const loopback = address.startsWith('127.');
    const origin = request.headers.origin;
    const allowed = hosted ? origin === undefined || origin === webOrigin
      : (loopback || isPrivateLanIPv4(address)) && (!origin || (loopback && origin === webOrigin));
    if (!allowed || request.url !== '/socket' || peers.size >= maxPeers) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(request, socket, head, ws => bind(ws, loopback, origin));
  });

  function bind(socket: WebSocket, loopback: boolean, origin: string | undefined) {
    const peer: Peer = { socket, alive: true, game: 'maze', sequence: -1 };
    let session: Session | undefined;
    peers.add(peer);
    const joinDeadline = setTimeout(() => fail(peer, 'invalid_session'), 5000);
    socket.on('pong', () => { peer.alive = true; });
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      clearTimeout(joinDeadline);
      peers.delete(peer);
      if (!session) return;
      if (peer.role === 'controller' && session.controller === peer) {
        session.controller = undefined;
        peerStatus(session.games[peer.game]);
      } else if (peer.role === 'game' && session.games[peer.game] === peer) {
        delete session.games[peer.game];
        delete session.states[peer.game];
        peerStatus(matchingController(session, peer.game));
      }
      expireWhenEmpty(session);
    });
    socket.on('message', (data, isBinary) => {
      const message = isBinary ? undefined : decodeMessage(data.toString());
      if (!message || (message.type !== 'rtc.signal' && Buffer.byteLength(data.toString()) > 2048)) return fail(peer, 'invalid_message');
      if (!session) {
        if (message.type !== 'session.join') return fail(peer, 'invalid_message');
        const { role, sessionId, game = 'maze', gameToken, rtc } = message.payload;
        const requested = sessions.get(sessionId);
        if (!requested) return fail(peer, 'invalid_session');
        if (role === 'game' && (hosted ? origin !== webOrigin || gameToken !== requested.gameToken : !loopback)) {
          return fail(peer, 'forbidden');
        }
        if (hosted && role === 'controller' && origin !== undefined) return fail(peer, 'forbidden');
        if (role === 'game' ? requested.games[game] : requested.controller) return fail(peer, 'role_busy');
        clearTimeout(joinDeadline);
        clearTimeout(requested.expiration);
        session = requested;
        peer.role = role;
        peer.game = game;
        peer.rtc = game === 'race' && rtc === true;
        const other = role === 'game' ? matchingController(session, game) : session.games[game];
        if (role === 'game') session.games[game] = peer;
        else session.controller = peer;
        peerStatus(peer, other, 'session.ready');
        peerStatus(other, peer);
        const state = session.states[game];
        if (role === 'controller' && state) send(peer, state);
        return;
      }
      if (message.type === 'rtc.signal' || message.type === 'rtc.probe') {
        const other = peer.role === 'game' ? matchingController(session, peer.game) : session.games[peer.game];
        const allowed = message.type === 'rtc.signal'
          ? message.payload.kind === 'stop' || message.payload.kind === (peer.role === 'game' ? 'offer' : 'answer')
          : message.payload.echo === (peer.role === 'controller');
        if (allowed && peer.rtc && other?.rtc) send(other, message);
        return;
      }
      if (peer.role === 'controller') {
        if (message.type === 'controller.input') {
          if (message.sequence <= peer.sequence) return;
          peer.sequence = message.sequence;
        } else if (message.type !== 'game.command') return fail(peer, 'forbidden');
        send(session.games[peer.game], message);
      } else {
        if (message.type === 'game.state') session.states[peer.game] = message;
        else if (message.type !== 'haptic.play') return fail(peer, 'forbidden');
        send(matchingController(session, peer.game), message);
      }
    });
  }
  const heartbeat = setInterval(() => {
    for (const peer of peers) {
      if (!peer.alive) { peer.socket.terminate(); continue; }
      peer.alive = false;
      if (peer.socket.readyState !== WebSocket.OPEN) continue;
      peer.socket.ping();
      if (peer.role) send(peer, { version, type: 'session.ping', payload: {} });
    }
  }, heartbeatMs);
  heartbeat.unref();

  return {
    sessionId: () => localSession?.id,
    createPairing() {
      if (!hosted || sessions.size >= maxSessions) return;
      const session = createSession();
      expireWhenEmpty(session, 60_000);
      return { sessionId: session.id, gameToken: session.gameToken! };
    },
    async close() {
      clearInterval(heartbeat);
      for (const peer of peers) peer.socket.terminate();
      await new Promise<void>(resolve => wss.close(() => resolve()));
      for (const session of sessions.values()) clearTimeout(session.expiration);
    },
  };
}

export async function startRelay({ port, ...options }: RelayOptions & { port: number }) {
  const http = createServer((_request, response) => { response.writeHead(404).end(); });
  const relay = attachRelay(http, { ...options, hosted: false });
  try {
    await new Promise<void>((resolve, reject) => {
      http.once('error', reject);
      http.listen(port, '0.0.0.0', resolve);
    });
  } catch (error) {
    await relay.close();
    throw error;
  }
  const address = http.address();
  if (!address || typeof address === 'string') throw new Error('Relay address unavailable.');
  return {
    port: address.port,
    sessionId: () => relay.sessionId()!,
    async close() {
      await relay.close();
      await new Promise<void>(resolve => http.close(() => resolve()));
    },
  };
}
