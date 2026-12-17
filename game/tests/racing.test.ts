import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Mesh, PerspectiveCamera, Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createTrack, exportRoad, monza, monzaOpeningEndSample, parseCircuit, recordCheckpoint, rettifiloEndSample, upcomingBrakingBoard } from '../src/racing/track.ts';
import { steeringFromRoll, steeringRate, stepDrive } from '../src/racing/drive.ts';
import { createChaseCamera, wrapAngle } from '../src/racing/chaseCamera.ts';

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

test('Blender road and braking boards align with the built-in track', async () => {
  const file = await readFile(new URL('../assets/monza-full.glb', import.meta.url));
  // The geometry test runs in Node. Browsers decode the embedded track textures.
  const loader = new GLTFLoader().register(() => ({ name: 'TestTextures', loadTexture: async () => new Texture() }));
  const { scene } = await loader.parseAsync(Uint8Array.from(file).buffer, '');
  scene.updateMatrixWorld(true);

  const track = createTrack(monza);
  const { samples, sides } = track;
  const sections = [
    { asphaltName: 'Rettifilo_Asphalt', first: 0, last: rettifiloEndSample },
    { asphaltName: 'Roggia_Asphalt', first: rettifiloEndSample, last: monzaOpeningEndSample },
    { asphaltName: 'Monza_Closing_Asphalt', first: monzaOpeningEndSample, last: samples.length },
  ];
  const roads: Mesh[] = [];
  for (const { asphaltName, first, last } of sections) {
    const expectedVertices = (last - first + 1) * 2;

    const asphalt = scene.getObjectByName(asphaltName);
    assert.ok(asphalt instanceof Mesh);
    roads.push(asphalt);
    const attribute = asphalt.geometry.attributes.position;
    const vertices = Array.from({ length: attribute.count }, (_, i) =>
      new Vector3().fromBufferAttribute(attribute, i).applyMatrix4(asphalt.matrixWorld));
    assert.equal(vertices.length, expectedVertices);
    assert.equal(asphalt.geometry.index!.count, (last - first) * 6);
    for (let i = first; i <= last; i++) {
      const index = i % samples.length;
      for (const offset of [-monza.width / 2, monza.width / 2]) {
        const edge = samples[index].clone().addScaledVector(sides[index], offset).setY(.039);
        assert.ok(vertices.some(vertex => vertex.distanceTo(edge) < .001), `Road edge is misaligned at sample ${i}`);
      }
    }
  }
  assert.ok(roads.every(road => road.material === roads[0].material), 'All sections share the asphalt material');

  const zones = [
    { boardName: 'Braking_marker', turnInPoint: 4, distances: [150, 100, 50] },
    { boardName: 'Roggia_Braking_Marker', turnInPoint: 13, distances: [150, 100, 50] },
    { boardName: 'Lesmo_Braking_Marker', turnInPoint: 16, distances: [50] },
    { boardName: 'Ascari_Braking_Marker', turnInPoint: 23, distances: [150, 100, 50] },
    { boardName: 'Alboreto_Braking_Marker', turnInPoint: 30, distances: [150, 100, 50] },
  ];
  const groups = zones.map(({ boardName, turnInPoint, distances }) => {
    const { x, z } = monza.points[turnInPoint];
    const turnIn = track.nearest(x, z).progress;
    return distances.map(distanceMeters => {
      const board = scene.getObjectByName(`${boardName}_${distanceMeters}_m`);
      assert.ok(board);
      assert.equal(board.userData.brakingDistanceMeters, distanceMeters);
      const position = board.getWorldPosition(new Vector3());
      const { progress: atMeters } = track.nearest(position.x, position.z);
      assert.ok(Math.abs(atMeters + distanceMeters - turnIn) < 1);
      return { atMeters, distanceMeters };
    });
  });
  const allBoards = groups.flat();
  for (const [i, board] of allBoards.entries()) {
    assert.equal(upcomingBrakingBoard(allBoards, board.atMeters - 10), board.distanceMeters);
    assert.equal(upcomingBrakingBoard(allBoards, board.atMeters + 3), board.distanceMeters);
    const next = allBoards[i + 1];
    const upcoming = next && next.atMeters - board.atMeters <= 80 ? next.distanceMeters : undefined;
    assert.equal(upcomingBrakingBoard(allBoards, board.atMeters + 5), upcoming);
  }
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

test('chase view dampens sudden steering corrections across the angle wrap', () => {
  const camera = new PerspectiveCamera(65, 2.4, .5, 500);
  const chase = createChaseCamera(camera);
  const car = new Vector3(100, 0, 100);
  const initialHeading = Math.PI - .1;
  chase(1 / 60, car, initialHeading, 0);
  chase(1 / 60, car, -Math.PI + .1, 0);
  const forward = camera.getWorldDirection(new Vector3());
  const change = wrapAngle(Math.atan2(forward.x, forward.z) - initialHeading);
  assert.ok(change > 0 && change < .04);
});

test('chase view previews the next Rettifilo curb and eases its field of view under braking', () => {
  const camera = new PerspectiveCamera(65, 2.4, .5, 500);
  const chase = createChaseCamera(camera);
  const track = createTrack(monza);
  for (let distance = 398; distance <= 448; distance += .35) {
    const car = track.point(distance, -1.7);
    chase(1 / 60, car.position, car.angle, 34, {
      heading: track.point(distance).angle,
      aheadHeading: track.point(distance + 25).angle,
    });
  }
  camera.updateMatrixWorld();
  const nextCurb = track.point(500, monza.width / 2).position.project(camera);
  assert.ok(Math.abs(nextCurb.x) < .25 && Math.abs(nextCurb.y) < 1 && nextCurb.z < 1);
  const approachFov = camera.fov;
  assert.ok(approachFov > 67 && approachFov < 71);
  const brakedCar = track.point(448, -1.7);
  chase(1 / 60, brakedCar.position, brakedCar.angle, 4);
  assert.ok(approachFov - camera.fov < .25);
  for (let frame = 0; frame < 90; frame++) chase(1 / 60, brakedCar.position, brakedCar.angle, 0);
  assert.ok(camera.fov < 65.1);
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
