import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';

const origins = process.argv.slice(2);
if (!origins.length) throw new Error('Pass one or more running Gyro web origins. Close the local Race Lab tab first.');
const samples = 180;
const send = (socket, type, payload, sequence) => socket.send(JSON.stringify({ version: 1, type, payload, sequence }));
const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

function open(address, origin) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(address, { origin, handshakeTimeout: 5000 });
    socket.once('error', reject);
    socket.once('open', () => resolve(socket));
  });
}

async function measure(url, hz) {
  const origin = new URL(url).origin;
  const response = await fetch(origin + '/api/pairing', { signal: AbortSignal.timeout(5000) });
  assert.ok(response.ok, 'Pairing API unavailable');
  const { gameAddress, sessionId, gameToken } = await response.json();
  const game = await open(gameAddress, origin);
  let phone;
  try {
    const inFlight = new Map();
    const results = new Map();
    let latest = 0;
    let reordered = 0;
    let joined = false;
    let paired = false;
    let failure;
    game.on('message', frame => {
      const message = JSON.parse(String(frame));
      if (message.type === 'session.error') failure = message.payload.code;
      if (message.type === 'session.ready') joined = true;
      if (message.type === 'session.peer' && message.payload.peerConnected) paired = true;
      if (message.type !== 'controller.input' || !inFlight.has(message.sequence)) return;
      if (message.sequence < latest) reordered++;
      latest = Math.max(latest, message.sequence);
      results.set(message.sequence, performance.now() - inFlight.get(message.sequence));
      inFlight.delete(message.sequence);
    });
    async function expectState(predicate, description) {
      for (let attempt = 0; attempt < 100 && !predicate() && !failure; attempt++) await delay(50);
      assert.ok(predicate(), failure ?? description);
    }
    send(game, 'session.join', { role: 'game', game: 'race', sessionId, gameToken });
    await expectState(() => joined, 'Browser role unavailable');
    phone = await open(gameAddress);
    phone.on('message', frame => {
      const message = JSON.parse(String(frame));
      if (message.type === 'session.error') failure = message.payload.code;
      if (message.type === 'game.state') {
        send(phone, 'controller.input', { pitch: 0, roll: .15, throttle: false, brake: false }, message.payload.elapsedTime);
      }
    });
    send(phone, 'session.join', { role: 'controller', game: 'race', sessionId });
    await expectState(() => paired, 'Controller role unavailable');

    const started = performance.now();
    for (let sequence = 1; sequence <= samples; sequence++) {
      await delay(Math.max(0, started + (sequence - 1) * 1000 / hz - performance.now()));
      inFlight.set(sequence, performance.now());
      send(game, 'game.state', { status: 'playing', elapsedTime: sequence });
    }
    const actualHz = samples * 1000 / (performance.now() - started);
    if (inFlight.size) await delay(1100);
    const ordered = [...results].sort(([a], [b]) => a - b).map(([, rtt]) => rtt);
    const sorted = [...ordered].sort((a, b) => a - b);
    assert.ok(sorted.length, 'No input echoes arrived');
    const p = fraction => sorted[Math.ceil(fraction * sorted.length) - 1];
    console.log(JSON.stringify({ origin, hz, actualHz, sent: samples, received: sorted.length,
      missingRate: inFlight.size / samples, reorderedRate: reordered / samples,
      medianMs: p(.5), meanMs: mean(sorted), p95Ms: p(.95), p99Ms: p(.99),
      jitterMs: mean(ordered.slice(1).map((value, index) => Math.abs(value - ordered[index]))) }));
  } finally {
    phone?.terminate();
    game.terminate();
  }
}

for (const origin of origins) {
  for (const hz of [60, 100]) await measure(origin, hz);
}
