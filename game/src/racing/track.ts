import { CatmullRomCurve3, Vector3 } from 'three';
import monzaData from './monza-data.json';

export type TrackPoint = { x: number; z: number; elevation?: number };
export type Circuit = { name: string; width: number; points: TrackPoint[] };

const legacyMonza: Circuit = {
  name: 'Monza GP', width: 17,
  points: [
    [190, 331], [340, 331], [516, 331], [633, 331], [653, 330], [663, 316], [675, 317],
    [688, 330], [707, 327], [746, 300], [772, 257], [778, 212], [761, 174], [753, 155],
    [765, 140], [754, 123], [733, 95], [706, 76], [684, 82], [675, 113], [659, 128],
    [622, 141], [482, 175], [388, 204], [362, 201], [349, 181], [331, 183], [313, 211],
    [291, 221], [172, 224], [110, 232], [74, 254], [62, 284], [72, 311], [105, 327],
  ].map(([x, z]) => ({ x, z })),
};

// Display width is the midpoint of Monza's published 10–12 m range.
export const monza: Circuit = { name: 'Monza GP', width: 11, points: monzaData.points };
export const corners = monzaData.corners;
export const maxControlPoints = 400;

function matches(circuit: Circuit, reference: Circuit) {
  return circuit.name === reference.name && circuit.width === reference.width &&
    circuit.points.length === reference.points.length && circuit.points.every((point, i) =>
      point.x === reference.points[i].x && point.z === reference.points[i].z &&
      (point.elevation ?? 0) === (reference.points[i].elevation ?? 0));
}

export const isStockMonza = (circuit: Circuit) => matches(circuit, monza);
export const upgradeSavedMonza = (circuit: Circuit) => matches(circuit, legacyMonza) ? monza : circuit;

export function parseCircuit(raw: unknown): Circuit {
  if (typeof raw !== 'object' || raw === null) throw new Error('Choose a Gyro circuit JSON file.');
  const { name, width, points } = raw as Partial<Circuit>;
  if (typeof name !== 'string' || !name.trim() || name.length > 60 || typeof width !== 'number'
    || !Number.isFinite(width) || width < 8 || width > 32 || !Array.isArray(points) || points.length < 4 || points.length > maxControlPoints) {
    throw new Error('A circuit needs a name, width between 8 and 32, and 4–400 control points.');
  }
  const filtered = points.map(point => {
    if (point === null || typeof point !== 'object' || !Number.isFinite(point.x) || !Number.isFinite(point.z)
      || point.x < 0 || point.x > 6000 || point.z < 0 || point.z > 6000
      || (point.elevation !== undefined && (!Number.isFinite(point.elevation) || Math.abs(point.elevation) > 500))) throw new Error('Control points must stay inside the map.');
    return { x: point.x, z: point.z, ...(point.elevation === undefined ? {} : { elevation: point.elevation }) };
  });
  const circuit = { name: name.trim(), width, points: filtered };
  if (filtered.some((point, index) => {
    const next = filtered[(index + 1) % filtered.length];
    return Math.hypot(point.x - next.x, point.z - next.z) < .15;
  })) throw new Error('Move adjacent control points farther apart.');
  if (createTrack(circuit).length < 60) throw new Error('The circuit is too short to race.');
  return circuit;
}

export function createTrack(circuit: Circuit) {
  const curve = new CatmullRomCurve3(circuit.points.map(p => new Vector3(p.x, p.elevation ?? 0, p.z)), true, 'centripetal');
  curve.arcLengthDivisions = Math.max(1200, circuit.points.length * 32);
  const length = curve.getLength();
  const count = Math.max(120, Math.ceil(length / 2.6));
  const step = length / count;
  const samples = curve.getSpacedPoints(count).slice(0, -1);
  const sides = samples.map((_, i) => {
    const delta = samples[(i + 1) % count].clone().sub(samples[(i + count - 1) % count]).setY(0).normalize();
    return new Vector3(-delta.z, 0, delta.x);
  });
  const wrap = (index: number) => ((index % count) + count) % count;
  const point = (distance: number, offset = 0) => {
    const index = Math.floor(distance / step);
    const mix = distance / step - index;
    const right = sides[wrap(index)].clone().lerp(sides[wrap(index + 1)], mix).normalize();
    return { position: samples[wrap(index)].clone().lerp(samples[wrap(index + 1)], mix).addScaledVector(right, offset),
      right, angle: Math.atan2(right.z, -right.x) };
  };
  function nearest(x: number, z: number, hint?: number) {
    let closest = 0, offsetSquared = Infinity, progress = 0;
    const start = hint === undefined ? 0 : hint - 34;
    const total = hint === undefined ? count : Math.min(count, 69);
    for (let i = start; i < start + total; i++) {
      const current = wrap(i), next = wrap(i + 1);
      const a = samples[current], b = samples[next];
      const dx = b.x - a.x, dz = b.z - a.z;
      const fraction = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      const distance = (x - a.x - dx * fraction) ** 2 + (z - a.z - dz * fraction) ** 2;
      if (distance >= offsetSquared) continue;
      closest = current; offsetSquared = distance; progress = (current + fraction) * step % length;
    }
    return { index: closest, distance: Math.sqrt(offsetSquared), progress };
  }
  return { length, samples, sides, point, nearest };
}

export type Track = ReturnType<typeof createTrack>;

export function upcomingBrakingBoard(boards: readonly { atMeters: number; distanceMeters: number }[], progress: number) {
  // Keep the board visible slightly past its post, then show the next one.
  return boards.find(board => progress <= board.atMeters + 4 && board.atMeters - progress <= 75)?.distanceMeters;
}

export function recordCheckpoint(progress: number, previous: number, nextCheckpoint: number, length: number) {
  const forward = (progress - previous + length) % length;
  if (!forward || forward > length / 8) return nextCheckpoint;
  const target = (nextCheckpoint % 4) * length / 4;
  const distance = (target - previous + length) % length;
  return distance > 0 && distance <= forward ? nextCheckpoint + 1 : nextCheckpoint;
}

export function exportRoad(circuit: Circuit, endSample?: number, firstSample = 0) {
  const { samples, sides } = createTrack(circuit);
  const start = endSample === undefined ? 0 : firstSample;
  const section = endSample === undefined ? samples : samples.slice(start, endSample + 1);
  const vertices = section.flatMap((p, i) => [-1, 1].map(sign => {
    const edge = p.clone().addScaledVector(sides[start + i], sign * circuit.width / 2);
    return 'v ' + edge.x.toFixed(3) + ' ' + (420 - edge.z).toFixed(3) + ' ' + edge.y.toFixed(3);
  }));
  const segmentCount = section.length - (endSample === undefined ? 0 : 1);
  const faces = Array.from({ length: segmentCount }, (_, i) => {
    const a = i * 2 + 1, b = ((i + 1) % section.length) * 2 + 1;
    return 'f ' + [a, a + 1, b + 1, b].join(' ');
  });
  return ['# Gyro circuit road, metres, Z up', 'o Gyro_Road', ...vertices, ...faces, ''].join('\n');
}
