import type { ConnectionState, PairingInfo } from '../components/Pairing.tsx';
import type { GameState } from '../game/physics.ts';
import { decodeMessage, heartbeatTimeoutMs, staleInputMs, type ClientMessage, type ControllerInput, type GameMode, type Haptic, version } from '../protocol/messages.ts';

type Options = {
  game?: GameMode;
  onPairing: (info: PairingInfo) => void;
  onConnection: (state: ConnectionState) => void;
  onReset: () => void;
};
type PairingResponse = PairingInfo & { gameAddress: string; gameToken?: string };

const neutral: ControllerInput = { pitch: 0, roll: 0 };

export function connectGame(options: Options) {
  const abort = new AbortController();
  const inputTimeoutMs = options.game === 'race' ? 130 : staleInputMs;
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let joined = false;
  let paired = false;
  let lastSequence = -1;
  let lastMessage = 0;
  let latest: { input: ControllerInput; at: number } | undefined;
  let state: GameState = { status: 'ready', elapsedTime: 0 };
  let lastStateAt = -Infinity;
  let hostedPairing: PairingResponse | undefined;

  function send(message: ClientMessage) {
    if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 8192) {
      socket.send(JSON.stringify(message));
    }
  }

  function clearInput() {
    lastSequence = -1;
    latest = undefined;
  }

  function schedule() {
    const wait = Math.min(8000, 400 * 2 ** Math.min(attempts++, 5));
    retry = setTimeout(open, wait);
  }

  async function open() {
    try {
      let info = hostedPairing;
      if (!info) {
        const response = await fetch('/api/pairing', { cache: 'no-store', signal: abort.signal });
        if (!response.ok) throw new Error('Pairing unavailable');
        info = await response.json() as PairingResponse;
      }
      if (abort.signal.aborted) return;
      const { gameAddress, gameToken, ...pairing } = info;
      if (gameToken) hostedPairing = info;
      options.onPairing(pairing);
      const nextSocket = new WebSocket(gameAddress);
      socket = nextSocket;
      lastMessage = performance.now();
      let busy = false;
      nextSocket.addEventListener('open', () => {
        send({ version, type: 'session.join', payload: { role: 'game', sessionId: pairing.sessionId, game: options.game,
          ...(gameToken ? { gameToken } : {}) } });
      });
      nextSocket.addEventListener('close', () => {
        if (abort.signal.aborted) return;
        socket = undefined;
        joined = false;
        paired = false;
        clearInput();
        options.onConnection(busy ? 'busy' : 'offline');
        schedule();
      });
      nextSocket.addEventListener('message', event => {
        if (typeof event.data !== 'string') return;
        const message = decodeMessage(event.data);
        if (!message) return;
        lastMessage = performance.now();
        if (message.type === 'session.error') {
          busy = message.payload.code === 'role_busy';
          if (gameToken && message.payload.code === 'invalid_session') hostedPairing = undefined;
        } else if (message.type === 'session.ready' || message.type === 'session.peer') {
          joined = true;
          attempts = 0;
          paired = message.payload.peerConnected;
          clearInput();
          options.onConnection(paired ? 'connected' : 'waiting');
          if (message.type === 'session.ready' || paired) send({ version, type: 'game.state', payload: state });
        } else if (joined && paired && message.type === 'controller.input' && message.sequence > lastSequence) {
          lastSequence = message.sequence;
          latest = { input: message.payload, at: performance.now() };
        } else if (joined && paired && message.type === 'game.command') {
          options.onReset();
        }
      });
    } catch {
      if (!abort.signal.aborted) {
        options.onConnection('offline');
        schedule();
      }
    }
  }

  const close = () => socket?.close();
  window.addEventListener('pagehide', close);
  const heartbeat = setInterval(() => {
    if (socket && performance.now() - lastMessage > heartbeatTimeoutMs) socket.close();
  }, 1000);
  void open();
  return {
    readInput: () => latest && performance.now() - latest.at < inputTimeoutMs ? latest.input : neutral,
    publish(nextState: GameState) {
      const changed = state.status !== nextState.status;
      state = nextState;
      const now = performance.now();
      if (joined && (changed || now - lastStateAt >= 200)) {
        send({ version, type: 'game.state', payload: state });
        lastStateAt = now;
      }
    },
    effect(effect: Haptic['payload']['effect'], intensity: number, sharpness: number) {
      if (joined && paired) send({ version, type: 'haptic.play', payload: { effect, intensity, sharpness } });
    },
    dispose() {
      abort.abort();
      clearTimeout(retry);
      clearInterval(heartbeat);
      window.removeEventListener('pagehide', close);
      close();
    },
  };
}
