import assert from 'node:assert/strict';
import test from 'node:test';
import WebSocket from 'ws';
import { startRelay } from '../server/relay.ts';
import { decodeMessage, type GameMode, type Message, type Role, version } from '../src/protocol/messages.ts';

function connect(port: number, role: Role, sessionId: string, game?: GameMode) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/socket`);
  const inbox: Message[] = [];
  socket.on('message', data => {
    const message = decodeMessage(data.toString());
    if (message) inbox.push(message);
  });
  const send = (type: string, payload: object, sequence?: number) =>
    socket.send(JSON.stringify({ version, type, payload, sequence }));
  socket.on('open', () => send('session.join', { role, sessionId, game }));
  const next = async (type: Message['type']) => {
    for (let tries = 0; tries < 100; tries++) {
      const index = inbox.findIndex(message => message.type === type);
      if (index >= 0) return inbox.splice(index, 1)[0];
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('Missing ' + type);
  };
  return { socket, inbox, send, next };
}

test('protocol validation rejects malformed messages and clamps finite motion', () => {
  assert.equal(decodeMessage('['), undefined);
  assert.equal(decodeMessage('{"version":1,"type":"controller.input","sequence":0,"payload":{"pitch":0,"roll":0,"brake":1}}'), undefined);
  assert.equal(decodeMessage('{"version":1,"type":"session.join","payload":{"role":"game","sessionId":"123456abcdef","game":"other"}}'), undefined);
  assert.equal(decodeMessage('{"version":2,"type":"session.ping","payload":{}}'), undefined);
  assert.equal(decodeMessage('{"version":1,"type":"game.command","payload":{"action":"skip"}}'), undefined);
  assert.equal(decodeMessage('{"version":1,"type":"controller.input","sequence":-1,"payload":{"pitch":0,"roll":0}}'), undefined);
  assert.deepEqual(decodeMessage('{"version":1,"type":"controller.input","sequence":2,"payload":{"pitch":4,"roll":-3}}'),
    { version, type: 'controller.input', sequence: 2, payload: { pitch: 1, roll: -1 } });
});

test('relay pairs, clamps, drops duplicate input, and relays state, reset and haptics across reconnect', async () => {
  const relay = await startRelay({ port: 0, webOrigin: 'http://127.0.0.1:5173', heartbeatMs: 120 });
  try {
    const game = connect(relay.port, 'game', relay.sessionId());
    assert.deepEqual((await game.next('session.ready')).payload, { peerConnected: false });
    const state = { status: 'playing', elapsedTime: 2.5 };
    game.send('game.state', state);
    const controller = connect(relay.port, 'controller', relay.sessionId());
    assert.deepEqual((await controller.next('session.ready')).payload, { peerConnected: true });
    assert.deepEqual((await game.next('session.peer')).payload, { peerConnected: true });
    assert.deepEqual((await controller.next('game.state')).payload, state);
    const busy = connect(relay.port, 'controller', relay.sessionId());
    assert.deepEqual((await busy.next('session.error')).payload, { code: 'role_busy' });
    const expired = connect(relay.port, 'controller', '000000000000');
    assert.deepEqual((await expired.next('session.error')).payload, { code: 'invalid_session' });

    controller.send('controller.input', { pitch: -3, roll: 0.4 }, 10);
    controller.send('controller.input', { pitch: 0, roll: 0 }, 10);
    controller.send('controller.input', { pitch: 0, roll: 0 }, 9);
    controller.send('game.command', { action: 'reset' });
    assert.deepEqual((await game.next('controller.input')).payload, { pitch: -1, roll: 0.4 });
    assert.deepEqual((await game.next('game.command')).payload, { action: 'reset' });
    assert.ok(!game.inbox.some(message => message.type === 'controller.input'));

    game.send('haptic.play', { effect: 'collision', intensity: 3, sharpness: -1 });
    assert.deepEqual((await controller.next('haptic.play')).payload, { effect: 'collision', intensity: 1, sharpness: 0 });
    game.send('haptic.play', { effect: 'exit', intensity: 0.8, sharpness: 0.7 });
    assert.deepEqual((await controller.next('haptic.play')).payload, { effect: 'exit', intensity: 0.8, sharpness: 0.7 });
    await game.next('session.ping');

    controller.socket.close();
    assert.deepEqual((await game.next('session.peer')).payload, { peerConnected: false });
    const reconnected = connect(relay.port, 'controller', relay.sessionId());
    await reconnected.next('session.ready');
    assert.deepEqual((await game.next('session.peer')).payload, { peerConnected: true });
    reconnected.send('controller.input', { pitch: 0.1, roll: 0.5 }, 0);
    assert.deepEqual((await game.next('controller.input')).payload, { pitch: 0.1, roll: 0.5 });
    reconnected.send('haptic.play', { effect: 'exit', intensity: 1, sharpness: 1 });
    assert.deepEqual((await reconnected.next('session.error')).payload, { code: 'forbidden' });
  } finally {
    await relay.close();
  }
});

test('empty relay rotates an inactive pairing session', async () => {
  const relay = await startRelay({ port: 0, idleMs: 45, webOrigin: 'http://127.0.0.1:5173' });
  try {
    const original = relay.sessionId();
    const game = connect(relay.port, 'game', original);
    await game.next('session.ready');
    const closed = new Promise<void>(resolve => game.socket.once('close', () => resolve()));
    game.socket.close();
    await closed;
    for (let tries = 0; tries < 25 && relay.sessionId() === original; tries++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.notEqual(relay.sessionId(), original);
  } finally {
    await relay.close();
  }
});


test('switching controller modes isolates steering, pedals, reset and game state', async () => {
  const relay = await startRelay({ port: 0, webOrigin: 'http://127.0.0.1:5173' });
  try {
    const session = relay.sessionId();
    const maze = connect(relay.port, 'game', session);
    const race = connect(relay.port, 'game', session, 'race');
    await maze.next('session.ready');
    await race.next('session.ready');
    maze.send('game.state', { status: 'playing', elapsedTime: 19 });
    race.send('game.state', { status: 'ready', elapsedTime: 0 });
    const mazeController = connect(relay.port, 'controller', session);
    await mazeController.next('session.ready');
    await maze.next('session.peer');
    assert.deepEqual((await mazeController.next('game.state')).payload, { status: 'playing', elapsedTime: 19 });
    mazeController.socket.close();
    assert.deepEqual((await maze.next('session.peer')).payload, { peerConnected: false });
    const raceController = connect(relay.port, 'controller', session, 'race');
    assert.deepEqual((await raceController.next('session.ready')).payload, { peerConnected: true });
    assert.deepEqual((await race.next('session.peer')).payload, { peerConnected: true });
    assert.deepEqual((await raceController.next('game.state')).payload, { status: 'ready', elapsedTime: 0 });
    const pedals = { pitch: 0, roll: 0.5, throttle: true, brake: false };
    raceController.send('controller.input', pedals, 0);
    raceController.send('game.command', { action: 'reset' });
    assert.deepEqual((await race.next('controller.input')).payload, pedals);
    await race.next('game.command');
    assert.ok(!maze.inbox.some(message => message.type === 'controller.input' || message.type === 'game.command'));
    const feedback = { effect: 'off_track', intensity: .6, sharpness: .25 };
    race.send('haptic.play', feedback);
    assert.deepEqual((await raceController.next('haptic.play')).payload, feedback);

    raceController.socket.close();
    assert.deepEqual((await race.next('session.peer')).payload, { peerConnected: false });
  } finally { await relay.close(); }
});
