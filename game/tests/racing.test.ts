import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Box3, Mesh, PerspectiveCamera, Raycaster, Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { corners, createTrack, exportRoad, monza, parseCircuit, recordCheckpoint, upcomingBrakingBoard } from '../src/racing/track.ts';
import { steeringFromRoll, steeringRate, stepDrive } from '../src/racing/drive.ts';
import { cars, makeCar } from '../src/racing/garage.ts';
import { createChaseCamera, wrapAngle } from '../src/racing/chaseCamera.ts';

test('circuit rounds trips and its sampled road closes with exportable faces', () => {
  const circuit = parseCircuit(JSON.parse(JSON.stringify(monza)));
  assert.deepEqual(circuit, monza);
  const track = createTrack(circuit);
  assert.ok(Math.abs(track.length - 5793) < 5);
  assert.equal(circuit.width, 11);
  const heights = track.samples.map(point => point.y);
  assert.ok(Math.abs(Math.max(...heights) - Math.min(...heights) - 12.8) < .15);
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
  const asphalt = scene.getObjectByName('Monza_Asphalt');
  const paint = scene.getObjectByName('White_Edge_Line');
  assert.ok(asphalt instanceof Mesh && paint instanceof Mesh);
  const surroundings: Mesh[] = [];
  scene.traverse(object => {
    if (object instanceof Mesh && /^(Monza_Surrounding_Ground|Grass_Verge|Paved_Road_Margin)|_Runoff/.test(object.name)) {
      surroundings.push(object);
    }
  });
  assert.ok(surroundings.length > 0);
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0));
  const sampleSpacing = track.length / track.samples.length;
  for (let i = 0; i < track.samples.length; i++) {
    for (const offset of [-4.65, .23, 4.65]) {
      const { position } = track.point((i + .37) * sampleSpacing, offset);
      ray.ray.origin.copy(position).setY(50);
      const hits: ReturnType<Raycaster["intersectObject"]> = ray.intersectObject(asphalt, false);
      assert.equal(hits.length, 1, `Expected one asphalt layer at sample ${i}, offset ${offset}`);
      assert.ok(Math.abs(hits[0].point.y - position.y - .039) < .06);
      if (i % 9 === 0) {
        ray.far = 50 - hits[0].point.y - .002;
        assert.equal(ray.intersectObjects(surroundings, false).length, 0, `Clear asphalt at sample ${i}, offset ${offset}`);
        ray.far = Infinity;
      }
    }
  }

  const zones = corners.filter(({ name }) => ['Rettifilo', 'Roggia', 'Ascari', 'Alboreto'].includes(name));
  const groups = zones.map(({ name, entryIndex }) => {
    const boardName = name + '_Braking_Marker';
    const distances = [150, 100, 50];
    const { x, z } = monza.points[entryIndex];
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
  const kerbs: Mesh[] = [];
  scene.traverse(object => {
    if (object instanceof Mesh && /_Kerb(?:_|$)/.test(object.name)) kerbs.push(object);
  });
  assert.ok(kerbs.length > 0);
  let crest = 0;
  for (const kerb of kerbs) {
    const vertices = kerb.geometry.attributes.position;
    for (let i = 0; i < vertices.count; i++) {
      const p = new Vector3().fromBufferAttribute(vertices, i).applyMatrix4(kerb.matrixWorld);
      const road = track.point(track.nearest(p.x, p.z).progress).position;
      crest = Math.max(crest, p.y - road.y - .039);
    }
  }
  assert.ok(crest >= .08 && crest <= .18);

  const allBoards = groups.flat();
  for (const [i, board] of allBoards.entries()) {
    assert.equal(upcomingBrakingBoard(allBoards, board.atMeters - 10), board.distanceMeters);
    assert.equal(upcomingBrakingBoard(allBoards, board.atMeters + 3), board.distanceMeters);
    const next = allBoards[i + 1];
    const upcoming = next && next.atMeters - board.atMeters <= 80 ? next.distanceMeters : undefined;
    assert.equal(upcomingBrakingBoard(allBoards, board.atMeters + 5), upcoming);
  }
});

test('Monza follows clockwise corner directions and the Formula car is sized in metres', () => {
  const track = createTrack(monza);
  for (const name of ['Curva Grande', 'Lesmo 1', 'Lesmo 2', 'Alboreto']) {
    const corner = corners.find(candidate => candidate.name === name)!;
    const { x, z } = monza.points[corner.index];
    const { progress } = track.nearest(x, z);
    const turn = wrapAngle(track.point(progress + 20).angle - track.point(progress - 20).angle);
    assert.ok(turn < -.04, name);
  }
  const shape = new Box3().setFromObject(makeCar(cars[0])).getSize(new Vector3());
  assert.ok(Math.abs(shape.x - 1.9) < .025);
  assert.ok(shape.z > 4.7 && shape.z < 5.1);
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

test('chase view eases its field of view under braking', () => {
  const camera = new PerspectiveCamera(65, 2.4, .5, 500);
  const chase = createChaseCamera(camera);
  const track = createTrack(monza);
  const entry = monza.points[corners[0].entryIndex];
  const approach = track.nearest(entry.x, entry.z).progress - 26;
  for (let distance = approach - 50; distance <= approach; distance += .35) {
    const car = track.point(distance, -1.7);
    chase(1 / 60, car.position, car.angle, 34, {
      heading: track.point(distance).angle,
      aheadHeading: track.point(distance + 25).angle,
    });
  }
  camera.updateMatrixWorld();
  const nextCurb = track.point(approach + 45, monza.width / 2).position.project(camera);
  assert.ok(Math.abs(nextCurb.x) < .25 && Math.abs(nextCurb.y) < 1 && nextCurb.z < 1);
  const approachFov = camera.fov;
  assert.ok(approachFov > 67 && approachFov < 71);
  const brakedCar = track.point(approach, -1.7);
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
