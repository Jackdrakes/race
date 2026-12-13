import assert from 'node:assert/strict';
import test from 'node:test';
import { createTrack, exportRoad, monza, parseCircuit, recordCheckpoint } from '../src/racing/track.ts';
import { steeringFromRoll, steeringRate, stepDrive } from '../src/racing/drive.ts';

test('circuit rounds trips and its sampled road closes with exportable faces', () => {
  const circuit = parseCircuit(JSON.parse(JSON.stringify(monza)));
  assert.deepEqual(circuit, monza);
  const track = createTrack(circuit);
  assert.ok(track.length > 1400 && track.length < 2200);
  assert.ok(track.point(0).position.distanceTo(track.point(track.length).position) < 0.001);
  const offset = track.point(0, 4).position;
  assert.ok(Math.abs(track.nearest(offset.x, offset.z).distance - 4) < 0.2);
  const start = track.point(0);
  const straight = track.point(8).position.sub(start.position).normalize();
  assert.ok(straight.x * Math.sin(start.angle) + straight.z * Math.cos(start.angle) > 0.995);
  const obj = exportRoad(circuit).split('\n');
  assert.equal(obj.filter(line => line.startsWith('v ')).length, track.samples.length * 2);
  assert.equal(obj.filter(line => line.startsWith('f ')).length, track.samples.length);
  assert.match(obj.at(-2)!, / 2 1$/);
});

test('circuit import rejects invalid road widths and malformed points', () => {
  assert.throws(() => parseCircuit({ ...monza, width: 0 }), /width/);
  assert.throws(() => parseCircuit({ ...monza, points: [null, ...monza.points.slice(1)] }), /points/);
  assert.throws(() => parseCircuit({ ...monza, points: [monza.points[1], ...monza.points.slice(1)] }), /adjacent/);
});

test('race laps require ordered forward checkpoints and the finish line', () => {
  const length = 1600;
  let checkpoint = 1;
  assert.equal(recordCheckpoint(790, 805, checkpoint, length), 1);
  assert.equal(recordCheckpoint(5, 1590, checkpoint, length), 1);
  assert.equal(recordCheckpoint(825, 790, checkpoint, length), 1);
  checkpoint = recordCheckpoint(414, 395, checkpoint, length);
  assert.equal(checkpoint, 2);
  checkpoint = recordCheckpoint(811, 794, checkpoint, length);
  assert.equal(checkpoint, 3);
  checkpoint = recordCheckpoint(1202, 1190, checkpoint, length);
  assert.equal(checkpoint, 4);
  checkpoint = recordCheckpoint(4, 1595, checkpoint, length);
  assert.equal(checkpoint, 5);
});

test('brake pressure increases on hold and reverse waits for a stopped car', () => {
  const dt = 1 / 120;
  const car = { acceleration: 19, speed: 68 };
  let state = stepDrive({ speed: 25, brakeHold: 0, stoppedHold: 0 }, false, true, false, car, dt);
  const tapPressure = state.pressure;
  assert.ok(tapPressure > .28 && tapPressure < .35);
  for (let frame = 0; frame < 32; frame++) {
    state = stepDrive(state, false, true, false, car, dt);
  }
  assert.ok(state.pressure > tapPressure + .3 && state.speed > 0);
  for (let frame = 0; frame < 120 && state.speed > 0; frame++) state = stepDrive(state, false, true, false, car, dt);
  assert.equal(state.speed, 0);
  for (let frame = 0; frame < 48; frame++) {
    state = stepDrive(state, false, true, false, car, dt);
    assert.equal(state.speed, 0);
  }
  for (let frame = 0; frame < 9; frame++) state = stepDrive(state, false, true, false, car, dt);
  assert.ok(state.speed < 0);
  const released = stepDrive(state, false, false, false, car, dt);
  assert.equal(released.pressure, 0);
  assert.ok(released.speed > state.speed);
});

test('the car can move under its own power from a stop off track', () => {
  const car = { acceleration: 19, speed: 68 };
  let state = { speed: 0, brakeHold: 0, stoppedHold: 0 };
  for (let frame = 0; frame < 120; frame++) state = stepDrive(state, true, false, true, car, 1 / 120);
  assert.ok(state.speed > 9 && state.speed <= 16);
  for (let frame = 0; frame < 240; frame++) state = stepDrive(state, true, true, true, car, 1 / 120);
  assert.equal(state.speed, 0, 'holding both pedals brakes without engaging reverse');
});


test('steering remains responsive at race speed and changes sign in reverse', () => {
  const steering = 1.72;
  assert.equal(steeringRate(0, false, steering), 0);
  assert.ok(steeringRate(2, false, steering) > steering * .6);
  assert.ok(steeringRate(60, false, steering) > steering * .45);
  assert.ok(steeringRate(9, true, steering) < steeringRate(9, false, steering));
  assert.equal(steeringRate(-9, true, steering), -steeringRate(9, true, steering));
});

test('phone steering softens small turns and preserves direction at full lock', () => {
  assert.ok(steeringFromRoll(0) === 0);
  assert.ok(steeringFromRoll(.25) < 0 && steeringFromRoll(.25) > -.25);
  assert.equal(steeringFromRoll(-.25), -steeringFromRoll(.25));
  assert.equal(steeringFromRoll(1), -1);
  assert.equal(steeringFromRoll(-1), 1);
});
