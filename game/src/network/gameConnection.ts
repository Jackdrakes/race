import type { ConnectionState, PairingInfo } from '../components/Pairing.tsx';
import type { GameState } from '../game/physics.ts';
import { decodeMessage, heartbeatTimeoutMs, staleInputMs, type ClientMessage, type GameMode, type Haptic, type IceServer, type Input, type Probe, version } from '../protocol/messages.ts';
import { createRTCInput, type Transport } from './rtcInput.ts';
import { createLatestInput } from './latestInput.ts';

type Options = {
  game?: GameMode;
  onPairing: (info: PairingInfo) => void;
  onConnection: (state: ConnectionState) => void;
  onReset: () => void;
  onTransport?: (transport: Transport, candidate?: string, setupMs?: number) => void;
};
type PairingResponse = PairingInfo & { gameAddress: string; gameToken?: string; iceServers?: IceServer[] };

export function connectGame(options: Options) {
  const abort = new AbortController();
  const params = new URLSearchParams(location.search);
  const watchdog = Number(params.get('controllerWatchdogMs'));
  const inputTimeoutMs = options.game === 'race' ? (watchdog >= 100 && watchdog <= 500 ? watchdog : 130) : staleInputMs;
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let joined = false;
  let paired = false;
  let lastMessage = 0;
  let state: GameState = { status: 'ready', elapsedTime: 0 };
  let lastStateAt = -Infinity;
  let hostedPairing: PairingResponse | undefined;
  const preferRTC = options.game === 'race' && params.get('controllerTransport') !== 'websocket';
  const benchmark = options.game === 'race' && params.has('controllerBenchmark');
  const trace = import.meta.env.DEV && options.game === 'race' && params.has('controllerTrace') ? startInputTrace() : undefined;
  const rtcCapable = preferRTC || benchmark;
  let rtcPaired = false;
  const input = createLatestInput(inputTimeoutMs, options.game === 'race' ? 40 : 0);
  const rtc = createRTCInput({
    send, input: message => acceptInput(message, 'webrtc'),
    staleMs: inputTimeoutMs,
    echo(message) {
      if (benchmark) window.dispatchEvent(new CustomEvent('gyro-controller-echo', { detail: message.payload.sequence }));
    },
    status(transport, candidate, setupMs) {
      options.onTransport?.(transport, candidate, setupMs);
      if (benchmark) window.dispatchEvent(new CustomEvent('gyro-controller-transport', { detail: { transport, candidate } }));
    },
  });

  function acceptInput(message: Input, transport: 'websocket' | 'webrtc') {
    if (!joined || !paired) return false;
    const receivedAt = performance.now();
    if (!input.accept(message, receivedAt)) return false;
    trace?.record(message, transport, receivedAt);
    if (benchmark) window.dispatchEvent(new CustomEvent('gyro-controller-input', { detail: { transport, receivedAt } }));
    return true;
  }

  function probe(event: Event) {
    const { sequence, transport } = (event as CustomEvent<{ sequence: number; transport: string }>).detail ?? {};
    if (!rtcPaired || !Number.isSafeInteger(sequence) || sequence < 0) { event.preventDefault(); return; }
    const message: Probe = { version, type: 'rtc.probe', payload: { sequence, echo: false } };
    if (!(transport === 'webrtc' ? rtc.probe(message) : send(message))) event.preventDefault();
  }
  if (benchmark) window.addEventListener('gyro-controller-probe', probe);

  function send(message: ClientMessage) {
    if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 8192) {
      socket.send(JSON.stringify(message));
      return true;
    }
    return false;
  }

  function schedule() {
    const wait = Math.min(8000, 400 * 2 ** Math.min(attempts++, 5));
    retry = setTimeout(open, wait);
  }

  async function open() {
    try {
      let info = hostedPairing;
      if (!info) {
        const response = await fetch(preferRTC ? '/api/pairing?rtc=1' : '/api/pairing', { cache: 'no-store', signal: abort.signal });
        if (!response.ok) throw new Error('Pairing unavailable');
        info = await response.json() as PairingResponse;
      }
      if (abort.signal.aborted) return;
      const { gameAddress, gameToken, iceServers = [], ...pairing } = info;
      if (gameToken) hostedPairing = info;
      options.onPairing(pairing);
      const nextSocket = new WebSocket(gameAddress);
      socket = nextSocket;
      lastMessage = performance.now();
      let busy = false;
      nextSocket.addEventListener('open', () => {
        send({ version, type: 'session.join', payload: { role: 'game', sessionId: pairing.sessionId, game: options.game,
          ...(gameToken ? { gameToken } : {}), ...(rtcCapable ? { rtc: true } : {}) } });
      });
      nextSocket.addEventListener('close', () => {
        if (abort.signal.aborted) return;
        socket = undefined;
        joined = false;
        paired = false;
        rtcPaired = false;
        rtc.close();
        options.onTransport?.('Disconnected');
        input.reset();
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
          const peerConnected = message.payload.peerConnected;
          if (paired !== peerConnected || message.type === 'session.ready') input.reset();
          paired = peerConnected;
          const rtcConnected = paired && message.payload.rtc === true;
          if (!rtcConnected) rtc.close();
          if (preferRTC && rtcConnected && !rtcPaired) void rtc.start(iceServers);
          else if (!rtcConnected || !preferRTC) options.onTransport?.(paired ? 'WebSocket' : 'Disconnected');
          rtcPaired = rtcConnected;
          options.onConnection(paired ? 'connected' : 'waiting');
          if (message.type === 'session.ready' || paired) send({ version, type: 'game.state', payload: state });
        } else if (message.type === 'controller.input') {
          acceptInput(message, 'websocket');
        } else if (rtcPaired && message.type === 'rtc.signal') {
          void rtc.signal(message);
        } else if (benchmark && rtcPaired && message.type === 'rtc.probe' && message.payload.echo) {
          window.dispatchEvent(new CustomEvent('gyro-controller-echo', { detail: message.payload.sequence }));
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
    readInput: () => input.read(performance.now(), benchmark
      ? () => window.dispatchEvent(new Event('gyro-controller-stale')) : undefined),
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
      window.removeEventListener('gyro-controller-probe', probe);
      trace?.dispose();
      rtc.close();
      close();
    },
  };
}

function startInputTrace() {
  let batch: object[] = [];
  const flush = () => {
    if (!batch.length) return;
    const body = JSON.stringify(batch);
    batch = [];
    void fetch('/api/controller-trace', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
  };
  const timer = setInterval(flush, 500);
  window.addEventListener('pagehide', flush);
  return {
    record(message: Input, transport: string, receivedAt: number) {
      batch.push({ run: performance.timeOrigin, receivedAt, transport, sequence: message.sequence, roll: message.payload.roll });
      if (batch.length >= 80) flush();
    },
    dispose() {
      clearInterval(timer);
      window.removeEventListener('pagehide', flush);
      flush();
    },
  };
}
