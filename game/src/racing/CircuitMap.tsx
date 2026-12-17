import { useLayoutEffect, useMemo, useRef, type PointerEvent } from 'react';
import { corners, createTrack, isStockMonza, type Circuit, type TrackPoint } from './track.ts';

const mapWidth = 840;
const mapDepth = 430;

function makeLandscape() {
  const canvas = document.createElement('canvas');
  canvas.width = mapWidth * 2; canvas.height = mapDepth * 2;
  const context = canvas.getContext('2d')!;
  context.scale(2, 2);
  context.fillStyle = '#222e2c';
  context.fillRect(0, 0, mapWidth, mapDepth);
  let seed = 537;
  function random() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }
  for (let i = 0; i < 750; i++) {
    const x = random() * mapWidth, y = random() * mapDepth;
    context.fillStyle = random() < .48 ? '#263732' : '#1c2927';
    context.globalAlpha = .32;
    context.beginPath();
    context.ellipse(x, y, 12 + random() * 50, 8 + random() * 25, -.22, 0, Math.PI * 2);
    context.fill();
  }
  context.globalAlpha = 1;
  for (let y = -25; y < 480; y += 16) {
    context.beginPath();
    for (let x = 0; x <= mapWidth; x += 8) {
      const z = y + 18 * Math.sin(x / 103 + y * .024) + 7 * Math.cos(y * .066 + x / 55);
      if (x === 0) context.moveTo(x, z); else context.lineTo(x, z);
    }
    context.strokeStyle = '#90ac970e';
    context.lineWidth = 1;
    context.stroke();
  }
  for (let i = 0; i < 5200; i++) {
    const x = random() * mapWidth, y = random() * mapDepth;
    const noise = Math.sin(x * .02) + Math.cos(y * .045 + x * .01);
    if (noise < -.65 && random() > .15) continue;
    const radius = 1.4 + random() * 4.2;
    context.beginPath();
    context.arc(x + 1.2, y + 1.4, radius, 0, Math.PI * 2);
    context.fillStyle = '#09131070'; context.fill();
    context.beginPath();
    context.arc(x, y, radius * .86, 0, Math.PI * 2);
    context.fillStyle = ['#283b31', '#324739', '#3a5142', '#273e36', '#304033'][Math.floor(random() * 5)];
    context.fill();
  }
  context.strokeStyle = '#9db7a333';
  context.lineWidth = .7;
  for (let x = 0; x <= mapWidth; x += 40) {
    context.beginPath(); context.moveTo(x, 0); context.lineTo(x, mapDepth); context.stroke();
  }
  for (let y = 10; y <= mapDepth; y += 40) {
    context.beginPath(); context.moveTo(0, y); context.lineTo(mapWidth, y); context.stroke();
  }
  return canvas;
}

type Props = {
  circuit: Circuit; editing: boolean; selected: number;
  onSelect: (index: number) => void; onMove: (index: number, point: TrackPoint) => void;
};

export function CircuitMap({ circuit, editing, selected, onSelect, onMove }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const background = useRef<HTMLCanvasElement>(undefined);
  const projection = useRef({ scale: 1, x: 0, y: 0 });
  const dragging = useRef<number | undefined>(undefined);
  const track = useMemo(() => createTrack(circuit), [circuit]);

  useLayoutEffect(() => {
    const element = canvas.current!;
    const context = element.getContext('2d')!;
    background.current ??= makeLandscape();
    const render = () => {
      const { width, height } = element.getBoundingClientRect();
      const pixelRatio = Math.min(2, devicePixelRatio);
      element.width = width * pixelRatio; element.height = height * pixelRatio;
      const minX = Math.min(...circuit.points.map(point => point.x)) - 65;
      const minZ = Math.min(...circuit.points.map(point => point.z)) - 65;
      const worldWidth = Math.max(...circuit.points.map(point => point.x)) + 65 - minX;
      const worldDepth = Math.max(...circuit.points.map(point => point.z)) + 65 - minZ;
      const scale = Math.min(width / worldWidth, height / worldDepth);
      const x = (width - worldWidth * scale) / 2 - minX * scale;
      const y = (height - worldDepth * scale) / 2 - minZ * scale;
      projection.current = { scale, x, y };
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      context.drawImage(background.current!, 0, 0, width, height);
      context.translate(x, y);
      context.scale(scale, scale);
      const path = new Path2D();
      track.samples.forEach((point, index) => index ? path.lineTo(point.x, point.z) : path.moveTo(point.x, point.z));
      path.closePath();
      context.lineJoin = 'round';
      context.lineCap = 'round';
      context.shadowColor = '#081411'; context.shadowBlur = 15;
      context.strokeStyle = '#101815'; context.lineWidth = circuit.width + 14;
      context.stroke(path);
      context.shadowBlur = 0;
      context.strokeStyle = '#718076'; context.lineWidth = circuit.width + 5;
      context.stroke(path);
      context.strokeStyle = '#232a30'; context.lineWidth = circuit.width;
      context.stroke(path);
      context.setLineDash([3, 9]); context.strokeStyle = '#ccd2be88'; context.lineWidth = 1;
      context.stroke(path); context.setLineDash([]);

      const stripe = track.point(0);
      context.save();
      context.translate(stripe.position.x, stripe.position.z);
      context.rotate(-stripe.angle);
      for (let i = 0; i < 8; i++) for (let j = 0; j < 2; j++) {
        context.fillStyle = (i + j) % 2 ? '#fff4dc' : '#273533';
        context.fillRect((i / 8 - .5) * circuit.width, j * 2.7 - 2.7, circuit.width / 8, 2.7);
      }
      context.restore();
      context.fillStyle = '#e6eee5';
      context.font = `600 ${Math.max(10, 10 / scale)}px ui-monospace, monospace`;
      context.fillText('START / FINISH', stripe.position.x - 38 / scale, stripe.position.z + 15 / scale);

      if (!editing && isStockMonza(circuit)) {
        const offsets = [[-34, 12], [36, -8], [-24, 10], [16, -10], [22, 12], [-26, 12], [29, 10]];
        corners.forEach(({ name, index }, i) => {
          const point = circuit.points[index];
          const [dx, dy] = offsets[i];
          const lx = point.x + dx / scale, ly = point.z + dy / scale;
          context.beginPath(); context.moveTo(point.x, point.z); context.lineTo(lx, ly);
          context.strokeStyle = '#fd9a6b'; context.lineWidth = 1 / scale; context.stroke();
          context.fillStyle = '#fd9a6b';
          context.beginPath(); context.arc(point.x, point.z, 2.5 / scale, 0, Math.PI * 2); context.fill();
          context.font = `600 ${Math.max(10, 10 / scale)}px ui-monospace, monospace`;
          const labelWidth = context.measureText(name.toUpperCase()).width;
          const left = Math.max((4 - x) / scale, Math.min((width - 4 - x) / scale - labelWidth, lx - labelWidth / 2));
          context.fillStyle = '#182320ee'; context.fillRect(left - 4 / scale, ly - 10 / scale, labelWidth + 8 / scale, 15 / scale);
          context.fillStyle = '#eff1e3'; context.fillText(name.toUpperCase(), left, ly + 1);
        });
      }

      if (editing) {
        circuit.points.forEach((point, i) => {
          const active = selected === i;
          context.beginPath(); context.arc(point.x, point.z, (active ? 7 : 4.2) / scale, 0, Math.PI * 2);
          context.fillStyle = active ? '#fc8759' : '#ebecdb'; context.fill();
          context.strokeStyle = '#141c1b'; context.lineWidth = 1.5; context.stroke();
        });
      }
    };
    const observer = new ResizeObserver(render);
    observer.observe(element);
    render();
    return () => observer.disconnect();
  }, [circuit, track, editing, selected]);

  function pointer(event: PointerEvent<HTMLCanvasElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const { x, y, scale } = projection.current;
    return { x: (event.clientX - box.left - x) / scale, z: (event.clientY - box.top - y) / scale };
  }
  return <canvas className={editing ? 'rl-map is-editing' : 'rl-map'} ref={canvas} aria-label="Circuit plan"
    onPointerDown={event => {
      if (!editing) return;
      const point = pointer(event);
      let best = 13 / projection.current.scale, index = -1;
      circuit.points.forEach((candidate, i) => {
        const distance = Math.hypot(candidate.x - point.x, candidate.z - point.z);
        if (distance < best) { best = distance; index = i; }
      });
      if (index < 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      dragging.current = index;
      onSelect(index);
    }}
    onPointerMove={event => {
      if (dragging.current !== undefined) onMove(dragging.current, pointer(event));
    }}
    onLostPointerCapture={() => { dragging.current = undefined; }} />;
}
