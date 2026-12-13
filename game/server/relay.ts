import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { isIPv4 } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import { decodeMessage, type GameMode, type Role, type ServerMessage, type SessionError, type State, version } from '../src/protocol/messages.ts';

export function isPrivateLanIPv4(address: string) {
  if (!isIPv4(address)) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
    || (a === 169 && b === 254);
}

type RelayOptions = { port: number; webOrigin: string; idleMs?: number; heartbeatMs?: number };
type Peer = { socket: WebSocket; alive: boolean; role?: Role; game: GameMode; sequence: number };

export async function startRelay({ port, webOrigin, idleMs = 600_000, heartbeatMs = 5000 }: RelayOptions) {
  const http = createServer((_request, response) => { response.writeHead(404).end(); });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2048, perMessageDeflate: false });
  const games: Partial<Record<GameMode, Peer>> = {};
  const states: Partial<Record<GameMode, State>> = {};
  let controller: Peer | undefined;
  const peers = new Set<Peer>();
  let sessionId = randomBytes(6).toString('hex');
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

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
  const matchingController = (game: GameMode) => controller?.game === game ? controller : undefined;
  const peerStatus = (peer: Peer | undefined, peerConnected: boolean) =>
    send(peer, { version, type: 'session.peer', payload: { peerConnected } });
  http.on('upgrade', (request, socket, head) => {
    const address = request.socket.remoteAddress ?? '';
    const loopback = address.startsWith('127.');
    const origin = request.headers.origin;
    if ((!loopback && !isPrivateLanIPv4(address)) || request.url !== '/socket' || (origin && (!loopback || origin !== webOrigin))
      || peers.size >= 20) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, loopback));
  });

  wss.on('connection', (socket: WebSocket, loopback: boolean) => {
    const peer: Peer = { socket, alive: true, game: 'maze', sequence: -1 };
    peers.add(peer);
    const joinDeadline = setTimeout(() => fail(peer, 'invalid_session'), 5000);
    socket.on('pong', () => { peer.alive = true; });
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      clearTimeout(joinDeadline);
      peers.delete(peer);
      if (peer.role === 'controller' && controller === peer) {
        controller = undefined;
        peerStatus(games[peer.game], false);
      } else if (peer.role === 'game' && games[peer.game] === peer) {
        delete games[peer.game];
        delete states[peer.game];
        peerStatus(matchingController(peer.game), false);
      } else return;

      if (!controller && !games.maze && !games.race) {
        idleTimer = setTimeout(() => {
          sessionId = randomBytes(6).toString('hex');
        }, idleMs);
        idleTimer.unref();
      }
    });
    socket.on('message', (data, isBinary) => {
      const message = isBinary ? undefined : decodeMessage(data.toString());
      if (!message) return fail(peer, 'invalid_message');
      if (!peer.role) {
        if (message.type !== 'session.join') return fail(peer, 'invalid_message');
        const { role, sessionId: requested, game = 'maze' } = message.payload;
        if (requested !== sessionId) return fail(peer, 'invalid_session');
        if (role === 'game' && !loopback) return fail(peer, 'forbidden');
        if (role === 'game' ? games[game] : controller) return fail(peer, 'role_busy');
        clearTimeout(joinDeadline);
        clearTimeout(idleTimer);
        peer.role = role;
        peer.game = game;
        const other = role === 'game' ? matchingController(game) : games[game];
        if (role === 'game') games[game] = peer;
        else controller = peer;
        send(peer, { version, type: 'session.ready', payload: { peerConnected: !!other } });
        peerStatus(other, true);
        const state = states[game];
        if (role === 'controller' && state) send(peer, state);
        return;
      }
      if (peer.role === 'controller') {
        if (message.type === 'controller.input') {
          if (message.sequence <= peer.sequence) return;
          peer.sequence = message.sequence;
        } else if (message.type !== 'game.command') return fail(peer, 'forbidden');
        send(games[peer.game], message);
      } else {
        if (message.type === 'game.state') states[peer.game] = message;
        else if (message.type !== 'haptic.play') return fail(peer, 'forbidden');
        send(matchingController(peer.game), message);
      }
    });
  });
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

  try {
    await new Promise<void>((resolve, reject) => {
      http.once('error', reject);
      http.listen(port, '0.0.0.0', resolve);
    });
  } catch (error) {
    clearInterval(heartbeat);
    wss.close();
    throw error;
  }
  const address = http.address();
  if (!address || typeof address === 'string') throw new Error('Relay address unavailable.');
  return {
    port: address.port,
    sessionId: () => sessionId,
    async close() {
      clearInterval(heartbeat);
      for (const peer of peers) peer.socket.terminate();
      await new Promise<void>(resolve => wss.close(() => resolve()));
      clearTimeout(idleTimer);
      await new Promise<void>(resolve => http.close(() => resolve()));
    },
  };
}
