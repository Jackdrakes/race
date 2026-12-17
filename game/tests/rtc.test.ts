import assert from 'node:assert/strict';
import test from 'node:test';
import { benchmarkController } from '../src/network/controllerBenchmark.ts';
import { createLatestInput } from '../src/network/latestInput.ts';
import { createRTCInput, type Transport } from '../src/network/rtcInput.ts';
import { decodeMessage, type Input, type RTCSignal } from '../src/protocol/messages.ts';

const dataOnlySDP = 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';

test('Race eases stale roll before neutralizing, keeping pedals and disconnect safety', () => {
  const input = createLatestInput(130, 40);
  const frame: Input = { version: 1, type: 'controller.input', sequence: 1,
    payload: { pitch: 0, roll: -.8, throttle: true, brake: false } };
  input.accept(frame, 100);
  assert.equal(input.read(190).roll, -.8);
  assert.deepEqual(input.read(210), { ...frame.payload, roll: -.4 });
  assert.deepEqual(input.read(230), { pitch: 0, roll: 0 });
  input.accept({ ...frame, sequence: 2, payload: { ...frame.payload, roll: .6 } }, 240);
  assert.equal(input.read(240).roll, .6);
  input.reset();
  assert.deepEqual(input.read(241), { pitch: 0, roll: 0 });
});

test('benchmark distinguishes local probe skips from echo loss and records live input gaps', async () => {
  const window = new EventTarget();
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: window });
  const frame = globalThis.requestAnimationFrame;
  const cancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  let probeCount = 0;
  window.addEventListener('gyro-controller-probe', event => {
    const { sequence } = (event as CustomEvent<{ sequence: number }>).detail;
    const receivedAt = ++probeCount * 16;
    window.dispatchEvent(new CustomEvent('gyro-controller-input', { detail: { transport: 'webrtc', receivedAt } }));
    if (probeCount === 2) event.preventDefault();
    else window.dispatchEvent(new CustomEvent('gyro-controller-echo', { detail: sequence }));
  });
  try {
    const result = await benchmarkController('websocket', 100, 3);
    assert.equal(result.attempted, 3);
    assert.equal(result.notSent, 1);
    assert.equal(result.sent, 2);
    assert.equal(result.received, 2);
    assert.equal(result.missingRate, 0);
    assert.deepEqual(result.liveInput, {
      websocket: { received: 0, p95GapMs: null, maxGapMs: null },
      webrtc: { received: 3, p95GapMs: 16, maxGapMs: 16 },
    });
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    globalThis.requestAnimationFrame = frame;
    globalThis.cancelAnimationFrame = cancel;
  }
});

test('both transports share input order and neutralize stale pedals', () => {
  const input = createLatestInput(130);
  const frame = (sequence: number, throttle: boolean): Input => ({
    version: 1, type: 'controller.input', sequence, payload: { pitch: 0, roll: .5, throttle, brake: false },
  });
  assert.equal(input.accept(frame(10, true), 100), true);
  assert.equal(input.accept(frame(12, false), 105), true);
  assert.equal(input.accept(frame(11, true), 110), false);
  assert.equal(input.accept(frame(12, true), 112), false);
  assert.equal(input.read(234).throttle, false);
  let stale = 0;
  assert.deepEqual(input.read(235, () => { stale++; }), { pitch: 0, roll: 0 });
  input.read(270, () => { stale++; });
  assert.equal(stale, 1);
  assert.equal(input.accept(frame(13, true), 280), true);
  assert.equal(input.read(290).throttle, true);
  input.reset();
  assert.equal(input.accept(frame(0, false), 300), true);
});

test('signaling and probes reject invalid envelopes', () => {
  const id = '12345678-1234-1234-1234-123456789abc';
  const decode = (payload: object) => decodeMessage(JSON.stringify({ version: 1, type: 'rtc.signal', payload }));
  const offer = { id, kind: 'offer', sdp: dataOnlySDP, iceServers: [{ urls: ['stun:localhost:3478'] }] };
  assert.deepEqual(decode(offer)?.payload, offer);
  assert.equal(decode({ ...offer, id: 'other' }), undefined);
  assert.equal(decode({ ...offer, kind: 'answer' }), undefined);
  assert.equal(decode({ ...offer, sdp: 'invalid' }), undefined);
  assert.equal(decode({ ...offer, sdp: offer.sdp + 'm=audio 9 UDP/TLS/RTP/SAVPF 0\r\n' }), undefined);
  assert.equal(decode({ ...offer, iceServers: [{ urls: ['https://localhost'] }] }), undefined);
  assert.equal(decodeMessage('{"version":1,"type":"rtc.probe","payload":{"sequence":-1,"echo":false}}'), undefined);
});

test('Race switches from WebSocket only after valid DataChannel input and falls back on close', async () => {
  const channel: { onmessage?: (event: { data: string }) => void; onclose?: () => void } = {};
  const signals: RTCSignal[] = [];
  const states: Transport[] = [];
  const input = createLatestInput(130);
  let options: RTCDataChannelInit | undefined;
  let closed = false;
  class Peer {
    localDescription = { sdp: dataOnlySDP };
    iceGatheringState = 'complete';
    createDataChannel(_name: string, config: RTCDataChannelInit) { options = config; return channel; }
    createOffer() { return { type: 'offer', sdp: dataOnlySDP }; }
    setLocalDescription() {}
    getStats() { return new Map(); }
    close() { closed = true; }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'RTCPeerConnection');
  Object.defineProperty(globalThis, 'RTCPeerConnection', { configurable: true, value: Peer });
  const rtc = createRTCInput({ staleMs: 130, input: message => input.accept(message, 100), echo() {},
    send: signal => signals.push(signal), status: state => states.push(state) });
  const frame = (sequence: number): Input => ({
    version: 1, type: 'controller.input', sequence, payload: { pitch: 0, roll: .5, throttle: false, brake: false },
  });
  try {
    input.accept(frame(1), 98);
    await rtc.start([]);
    assert.deepEqual(options, { ordered: false, maxRetransmits: 0 });
    assert.equal(signals[0]?.payload.kind, 'offer');
    channel.onmessage?.({ data: JSON.stringify(frame(1)) });
    assert.deepEqual(states, ['WebRTC connecting']);
    channel.onmessage?.({ data: JSON.stringify(frame(2)) });
    assert.deepEqual(states, ['WebRTC connecting', 'WebRTC']);
    channel.onclose?.();
    assert.equal(signals[1]?.payload.kind, 'stop');
    assert.equal(states.at(-1), 'WebSocket fallback');
    assert.equal(closed, true);
    assert.equal(input.accept(frame(3), 102), true);
  } finally {
    rtc.close();
    if (original) Object.defineProperty(globalThis, 'RTCPeerConnection', original);
    else Reflect.deleteProperty(globalThis, 'RTCPeerConnection');
  }
});
