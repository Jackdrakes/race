import * as THREE from 'three';
import type { ControllerInput, Haptic } from '../protocol/messages.ts';
import { createChaseCamera, wrapAngle } from './chaseCamera.ts';
import { disposeObject, makeCar, cars, type Car } from './garage.ts';
import { steeringFromRoll, steeringRate, stepDrive } from './drive.ts';
import { lightRace } from './lighting.ts';
import { createTrack, recordCheckpoint, upcomingBrakingBoard, type Circuit, type Track } from './track.ts';

const step = 1 / 120;

export type RaceReadout = {
  time: number; speed: number; lap: number; position: number; throttle: boolean; reversing: boolean;
  countdown: number; finished: boolean; offTrack: boolean; bestLap: number | null;
  brakingBoard?: number;
  timing?: { framesPerSecond: number; stepsPerSecond: number };
};

function ribbon(track: Track, from: number, to: number, y: number, material: THREE.Material) {
  const vertices = track.samples.flatMap((p, index) => [from, to].flatMap(offset => {
    const edge = p.clone().addScaledVector(track.sides[index], offset);
    return [edge.x, edge.y + y, edge.z];
  }));
  const indices = track.samples.flatMap((_, index) => {
    const a = index * 2, b = (index + 1) % track.samples.length * 2;
    return [a, a + 1, b, b, a + 1, b + 1];
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, material);
}

function checkerboard(track: Track, width: number) {
  const group = new THREE.Group();
  const stripe = track.point(0);
  const white = new THREE.MeshBasicMaterial({ color: '#e7ece5' });
  const black = new THREE.MeshBasicMaterial({ color: '#171c20' });
  for (let column = 0; column < 10; column++) {
    for (let row = 0; row < 2; row++) {
      const square = new THREE.Mesh(new THREE.PlaneGeometry(width / 10, .85), (column + row) % 2 ? white : black);
      square.rotation.x = -Math.PI / 2;
      square.position.set((column + .5) / 10 * width - width / 2, 0, row * .85 - .425);
      group.add(square);
    }
  }
  group.rotation.y = stripe.angle;
  group.position.copy(stripe.position);
  group.position.y += .09;
  group.rotation.order = 'YXZ';
  group.rotation.x = -Math.atan((track.point(2).position.y - track.point(-2).position.y) / 4);
  return group;
}

export function createRace(host: HTMLElement, circuit: Circuit, car: Car, laps: number,
  replacement: THREE.Object3D | undefined, headingOffset: number, trackSection: THREE.Object3D | undefined,
  onReadout: (readout: RaceReadout) => void, readController: () => ControllerInput | undefined,
  onHaptic: (effect: Haptic['payload']['effect'], intensity: number, sharpness: number) => void) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.19;
  renderer.domElement.setAttribute('aria-label', 'Three-dimensional chase camera');
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(65, 1, .5, 500);
  const chase = createChaseCamera(camera);
  const sky = lightRace(scene);

  const track = createTrack(circuit);
  const road = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: .97, side: THREE.DoubleSide });
  const bounds = new THREE.Box3().setFromPoints(track.samples);
  const center = bounds.getCenter(new THREE.Vector3());
  const trackSize = bounds.getSize(new THREE.Vector3());
  if (!trackSection) {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(trackSize.x + 1400, trackSize.z + 1400), road('#46583d'));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(center.x, bounds.min.y - .025, center.z);
    scene.add(ground);
  }
  const width = circuit.width;
  const brakingBoards: { atMeters: number; distanceMeters: number }[] = [];
  if (trackSection) {
    const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const boardPosition = new THREE.Vector3();
    trackSection.traverse(object => {
      const distanceMeters = object.userData.brakingDistanceMeters;
      if (typeof distanceMeters === 'number' && Number.isFinite(distanceMeters) && distanceMeters > 0) {
        object.getWorldPosition(boardPosition);
        const { progress: atMeters } = track.nearest(boardPosition.x, boardPosition.z);
        brakingBoards.push({ atMeters, distanceMeters });
      }
      if (!(object instanceof THREE.Mesh)) return;
      for (const material of [object.material].flat()) {
        if (material instanceof THREE.MeshStandardMaterial && material.map && material.map.anisotropy !== anisotropy) {
          material.map.anisotropy = anisotropy;
          material.map.needsUpdate = true;
        }
      }
    });
    brakingBoards.sort((a, b) => a.atMeters - b.atMeters);
    scene.add(trackSection);
  }
  if (!trackSection) {
    scene.add(ribbon(track, -width * .79, width * .79, .015, road('#727568')));
    scene.add(ribbon(track, -width / 2, width / 2, .039, road('#343a40')));
    const white = road('#e9e8dc');
    scene.add(ribbon(track, -width / 2 + .18, -width / 2 + .42, .045, white));
    scene.add(ribbon(track, width / 2 - .42, width / 2 - .18, .045, white));
  }
  scene.add(checkerboard(track, width));

  const matrix = new THREE.Matrix4(), orientation = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0), unit = new THREE.Vector3(1, 1, 1);
  const curbs = trackSection ? undefined : new THREE.InstancedMesh(
    new THREE.BoxGeometry(.85, .09, 2.55), road('#ffffff'), track.samples.length * 2,
  );
  if (curbs) {
    const red = new THREE.Color('#db5143'), concrete = new THREE.Color('#e7e6d9');
    for (let i = 0; i < track.samples.length; i++) {
      for (const [sideIndex, side] of [-1, 1].entries()) {
        const p = track.point(i * track.length / track.samples.length, side * (width / 2 + .34));
        matrix.compose(p.position.addScaledVector(up, .07), orientation.setFromAxisAngle(up, p.angle), unit);
        const instance = i * 2 + sideIndex;
        curbs.setMatrixAt(instance, matrix);
        curbs.setColorAt(instance, i % 2 ? red : concrete);
      }
    }
    scene.add(curbs);
  }

  let seed = 3452;
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  const trees = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), road('#ffffff'), 760);
  const location = new THREE.Vector3(), scale = new THREE.Vector3(), foliage = new THREE.Color();
  let treeCount = 0;
  for (let i = 0; i < 1040 && treeCount < 760; i++) {
    const x = bounds.min.x - 85 + random() * (trackSize.x + 170);
    const z = bounds.min.z - 85 + random() * (trackSize.z + 170);
    const roadPoint = track.nearest(x, z);
    if (roadPoint.distance < width + 14) continue;
    const size = 2.5 + random() * 4.3;
    const height = size * (1.1 + random() * .6);
    matrix.compose(location.set(x, (trackSection ? track.point(roadPoint.progress).position.y - .7 : bounds.min.y) + height * .85, z), orientation.setFromAxisAngle(up, random() * 6), scale.set(size, height, size));
    trees.setMatrixAt(treeCount, matrix);
    trees.setColorAt(treeCount++, foliage.setHSL(.22 + random() * .09, .20 + random() * .20, .17 + random() * .15));
  }
  trees.count = treeCount;
  scene.add(trees);

  const player = new THREE.Group();
  const model = replacement?.clone(true) ?? makeCar(car);
  if (replacement) model.rotation.y = headingOffset;
  player.add(model);
  scene.add(player);
  const rivals = [ '#e4b567', '#a3c7ff', '#f0e9db' ].map((color, index) => {
    const object = makeCar(cars[index === 1 ? 0 : 1], color);
    scene.add(object);
    return { object, distance: 10 - 4 * index, speed: 0, touching: false, lane: (index - 1) * width * .22 + width * .12 };
  });

  let previous = 0, nextCheckpoint = 1, hint = 0, speed = 0, heading = 0;
  let drive = { speed: 0, brakeHold: 0, stoppedHold: 0, pressure: 0 };
  let accelerating = false;
  let time = 0, countdown = 3, lastLapStart = 0, bestLap: number | null = null, finished = false;
  const spawn = track.point(0, -width * .21);
  player.position.copy(spawn.position);
  heading = spawn.angle;
  player.rotation.y = heading;
  const keys = new Set<string>();
  const controls = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];
  const keyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || !controls.includes(event.code)
      || (event.code === 'Space' && event.target instanceof HTMLButtonElement)) return;
    event.preventDefault();
    keys.add(event.code);
  };
  const keyUp = (event: KeyboardEvent) => keys.delete(event.code);
  const clear = () => keys.clear();
  window.addEventListener('keydown', keyDown);
  window.addEventListener('keyup', keyUp);
  window.addEventListener('blur', clear);
  const held = (...codes: string[]) => codes.some(code => keys.has(code));
  const forward = new THREE.Vector3();
  let frame = 0, accumulator = 0, lastUpdate = performance.now(), lastReadout = -Infinity;
  let offTrack = false, position = 4, progress = 0;
  let timingStart = lastUpdate, frameCount = 0, stepCount = 0;
  let timing: RaceReadout['timing'];
  let nextImpact = 0, nextOffTrackFeedback = 0, nextBrakeFeedback = 0;

  function simulate() {
    if (finished) return;
    for (const rival of rivals) {
      const sample = track.point(rival.distance, rival.lane);
      rival.object.position.copy(sample.position);
      const grade = (track.point(rival.distance + 2).position.y - track.point(rival.distance - 2).position.y) / 4;
      rival.object.rotation.set(-Math.atan(grade), sample.angle, 0, 'YXZ');
      if (countdown > 0) continue;
      const turn = Math.abs(wrapAngle(track.point(rival.distance + 23).angle - sample.angle));
      const target = Math.max(16, (46 + rival.lane * 1.2) - turn * 22);
      rival.speed += THREE.MathUtils.clamp(target - rival.speed, -28 * step, 14 * step);
      rival.distance += rival.speed * step;
    }
    if (countdown > 0) { countdown = Math.max(0, countdown - step); return; }
    time += step;
    const road = track.nearest(player.position.x, player.position.z, hint);
    hint = road.index;
    const beyondEdge = road.distance > width * .5 + (offTrack ? .1 : .5);
    if (beyondEdge && !offTrack && time >= nextOffTrackFeedback) {
      onHaptic('off_track', THREE.MathUtils.clamp(.45 + Math.abs(speed) / 180, .45, .8), .25);
      nextOffTrackFeedback = time + .45;
    }
    offTrack = beyondEdge;
    const input = readController();
    const left = held('KeyA', 'ArrowLeft'), right = held('KeyD', 'ArrowRight');
    const steering = left || right ? Number(left) - Number(right) : steeringFromRoll(input?.roll ?? 0);
    const throttle = held('KeyW', 'ArrowUp') || input?.throttle === true;
    const brake = held('KeyS', 'ArrowDown', 'Space') || input?.brake === true;
    accelerating = throttle && !brake;
    const previousSpeed = speed;
    drive = stepDrive({ ...drive, speed }, throttle, brake, offTrack, car, step);
    speed = drive.speed;
    if (!brake) nextBrakeFeedback = 0;
    if (input?.brake && previousSpeed > .5 && time >= nextBrakeFeedback) {
      onHaptic('brake', .19 + drive.pressure * .61, .22 + drive.pressure * .33);
      nextBrakeFeedback = time + .14 + (1 - drive.pressure) * .09;
    }
    heading += steering * steeringRate(speed, offTrack, car.steering) * step;
    forward.set(Math.sin(heading), 0, Math.cos(heading));
    player.position.addScaledVector(forward, speed * step);
    const contactRadius = 2.4;
    for (const rival of rivals) {
      const separation = player.position.clone().sub(rival.object.position).setY(0);
      const distance = separation.length();
      if (distance > contactRadius + .6) rival.touching = false;
      if (distance <= .01 || distance >= contactRadius) continue;
      if (!rival.touching && time >= nextImpact) {
        const rivalHeading = rival.object.rotation.y;
        const closingSpeed = -((forward.x * speed - Math.sin(rivalHeading) * rival.speed) * separation.x
          + (forward.z * speed - Math.cos(rivalHeading) * rival.speed) * separation.z) / distance;
        onHaptic('collision', THREE.MathUtils.clamp(.32 + closingSpeed / 30, .32, 1), .72);
        nextImpact = time + .2;
      }
      rival.touching = true;
      player.position.addScaledVector(separation, (contactRadius - distance) / distance);
      speed *= .88;
    }
    const contact = track.nearest(player.position.x, player.position.z, hint);
    const surface = track.point(contact.progress);
    const grade = (track.point(contact.progress + 2).position.y - track.point(contact.progress - 2).position.y) / 4;
    player.position.y = surface.position.y;
    player.rotation.set(-Math.atan(grade) * Math.cos(heading - surface.angle), heading, 0, 'YXZ');
    if (!offTrack && speed > 0) {
      const next = recordCheckpoint(road.progress, previous, nextCheckpoint, track.length);
      if (next !== nextCheckpoint && next % 4 === 1) {
        const lapTime = time - lastLapStart;
        bestLap = Math.min(bestLap ?? lapTime, lapTime);
        lastLapStart = time;
        finished = next > laps * 4;
      }
      nextCheckpoint = next;
    }
    previous = road.progress;
    const lastGate = (nextCheckpoint - 1) % 4 * track.length / 4;
    const sinceGate = (road.progress - lastGate + track.length * 1.5) % track.length - track.length / 2;
    const validProgress = lastGate + THREE.MathUtils.clamp(sinceGate, 0, track.length / 4);
    progress = (Math.floor((nextCheckpoint - 1) / 4) * track.length) + validProgress;
    position = 1 + rivals.filter(rival => rival.distance > progress).length;
  }

  const resize = () => {
    const width = Math.max(1, host.clientWidth), height = Math.max(1, host.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  function draw(now: number) {
    const elapsed = Math.min(.08, (now - lastUpdate) / 1000);
    lastUpdate = now;
    accumulator += elapsed;
    frameCount += 1;
    while (accumulator >= step) {
      simulate();
      accumulator -= step;
      if (!finished) stepCount += 1;
    }
    if (now - timingStart >= 1000) {
      const seconds = (now - timingStart) / 1000;
      timing = { framesPerSecond: frameCount / seconds, stepsPerSecond: stepCount / seconds };
      timingStart = now;
      frameCount = 0;
      stepCount = 0;
    }
    const side = track.sides[hint];
    const guide = !offTrack && speed > 3 ? {
      heading: Math.atan2(side.z, -side.x),
      aheadHeading: track.point(previous + 13 + Math.min(21, speed * .34)).angle,
    } : undefined;
    chase(elapsed, player.position, heading, speed, guide);
    sky.position.copy(camera.position);
    renderer.render(scene, camera);
    if (now - lastReadout > 80) {
      lastReadout = now;
      onReadout({ speed: Math.round(Math.abs(speed) * 3.6), throttle: accelerating, reversing: speed < -.1,
        time, lap: Math.min(laps, Math.ceil(nextCheckpoint / 4)),
        brakingBoard: speed > 0 && !offTrack && !finished ? upcomingBrakingBoard(brakingBoards, previous) : undefined,
        position, countdown: Math.ceil(countdown), finished, offTrack, bestLap, timing });
    }
    frame = requestAnimationFrame(draw);
  }
  frame = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    window.removeEventListener('keydown', keyDown);
    window.removeEventListener('keyup', keyUp);
    window.removeEventListener('blur', clear);
    if (replacement) model.removeFromParent();
    trackSection?.removeFromParent();
    curbs?.dispose();
    trees.dispose();
    disposeObject(scene);
    renderer.dispose();
    renderer.domElement.remove();
  };
}
