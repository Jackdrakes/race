import { decodeMessage, version, type IceServer, type Input, type Probe, type RTCSignal } from '../protocol/messages.ts';

export type Transport = 'WebSocket' | 'WebRTC connecting' | 'WebRTC' | 'WebSocket fallback' | 'Disconnected';

export function createRTCInput(options: {
  send: (signal: RTCSignal) => void;
  input: (message: Input) => boolean;
  echo: (message: Probe) => void;
  status: (transport: Transport, candidate?: string, setupMs?: number) => void;
  staleMs: number;
}) {
  let peer: RTCPeerConnection | undefined;
  let channel: RTCDataChannel | undefined;
  let id: string | undefined;
  let watchdog: ReturnType<typeof setInterval> | undefined;
  let gathering: AbortController | undefined;
  let lastInput = 0;
  const inputPathTimeoutMs = Math.max(750, options.staleMs * 3);

  function close(notify = false) {
    if (id && notify) options.send({ version, type: 'rtc.signal', payload: { id, kind: 'stop' } });
    id = undefined;
    const previous = peer;
    peer = undefined;
    channel = undefined;
    clearInterval(watchdog);
    gathering?.abort();
    previous?.close();
    if (notify) options.status('WebSocket fallback');
  }

  async function start(iceServers: IceServer[]) {
    close();
    if (typeof RTCPeerConnection === 'undefined' || typeof crypto.randomUUID !== 'function') {
      options.status('WebSocket fallback');
      return;
    }
    const attempt = crypto.randomUUID();
    id = attempt;
    try {
      const connection = new RTCPeerConnection({ iceServers });
      peer = connection;
      const data = connection.createDataChannel('controller-input', { ordered: false, maxRetransmits: 0 });
      channel = data;
      const controller = new AbortController();
      gathering = controller;
      options.status('WebRTC connecting');
      const started = performance.now();
      let active = false;
      watchdog = setInterval(() => {
        const now = performance.now();
        if (id === attempt && ((!active && now - started > 12_000) || (active && now - lastInput > inputPathTimeoutMs))) close(true);
      }, 25);
      data.onclose = data.onerror = () => { if (id === attempt) close(true); };
      connection.oniceconnectionstatechange = () => {
        if (id === attempt && connection.iceConnectionState === 'failed') close(true);
      };
      data.onmessage = ({ data: raw }) => {
        if (id !== attempt || typeof raw !== 'string' || raw.length > 2048) return;
        const message = decodeMessage(raw);
        if (message?.type === 'rtc.probe' && message.payload.echo) options.echo(message);
        if (message?.type !== 'controller.input' || !options.input(message)) return;
        lastInput = performance.now();
        if (!active) {
          active = true;
          const setupMs = lastInput - started;
          options.status('WebRTC', undefined, setupMs);
          void candidatePair(connection).then(pair => {
            if (id === attempt) options.status('WebRTC', pair, setupMs);
          }).catch(() => {});
        }
      };
      await connection.setLocalDescription(await connection.createOffer());
      await gather(connection, controller.signal);
      if (id !== attempt || !connection.localDescription) return;
      options.send({ version, type: 'rtc.signal',
        payload: { id: attempt, kind: 'offer', sdp: connection.localDescription.sdp, iceServers } });
    } catch {
      if (id === attempt) close(true);
    }
  }

  return {
    start, close,
    async signal({ payload }: RTCSignal) {
      if (payload.id !== id) return;
      if (payload.kind === 'stop') { close(); options.status('WebSocket fallback'); }
      if (payload.kind !== 'answer' || !payload.sdp) return;
      try { await peer?.setRemoteDescription({ type: 'answer', sdp: payload.sdp }); }
      catch { if (payload.id === id) close(true); }
    },
    probe(message: Probe) {
      if (channel?.readyState !== 'open' || channel.bufferedAmount > 0) return false;
      try { channel.send(JSON.stringify(message)); return true; }
      catch { return false; }
    },
  };
}

function gather(peer: RTCPeerConnection, signal: AbortSignal) {
  if (peer.iceGatheringState === 'complete' || signal.aborted) return Promise.resolve();
  return new Promise<void>(resolve => {
    const finish = () => {
      peer.removeEventListener('icegatheringstatechange', change);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const change = () => { if (peer.iceGatheringState === 'complete') finish(); };
    peer.addEventListener('icegatheringstatechange', change);
    signal.addEventListener('abort', finish, { once: true });
  });
}

async function candidatePair(peer: RTCPeerConnection) {
  const stats = await peer.getStats();
  for (const report of stats.values()) {
    if (report.type !== 'transport' || !report.selectedCandidatePairId) continue;
    const pair = stats.get(report.selectedCandidatePairId);
    const local = stats.get(pair?.localCandidateId)?.candidateType;
    const remote = stats.get(pair?.remoteCandidateId)?.candidateType;
    if (local && remote) return `${local}/${remote}`;
  }
}
