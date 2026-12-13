import { Quaternion, Vector3 } from 'three';
import { createPhysics, type GameEffect, type GameState, type Tilt, stepSeconds } from './physics.ts';
import { createScene } from './scene.ts';
import { keyboard } from '../input/keyboard.ts';

type Options = {
  readInput: () => Tilt;
  maxTilt: () => number;
  onState: (state: GameState) => void;
  onEffect: (effect: GameEffect, intensity: number, sharpness: number) => void;
};

export async function startGame(host: HTMLElement, options: Options, signal: AbortSignal) {
  const physics = await createPhysics();
  if (signal.aborted) {
    physics.dispose();
    return;
  }
  let scene: ReturnType<typeof createScene>;
  try {
    scene = createScene(host);
  } catch (error) {
    physics.dispose();
    throw error;
  }
  physics.onEffect = options.onEffect;
  const previousPosition = new Vector3();
  const currentPosition = new Vector3();
  const displayPosition = new Vector3();
  const previousRotation = new Quaternion();
  const currentRotation = new Quaternion();
  const displayRotation = new Quaternion();
  const lastTilt: Tilt = { pitch: 0, roll: 0 };
  const copyMarble = () => {
    const { x, y, z } = physics.marble.translation();
    const rotation = physics.marble.rotation();
    currentPosition.set(x, y, z);
    currentRotation.set(rotation.x, rotation.y, rotation.z, rotation.w);
  };
  const sync = () => {
    copyMarble();
    previousPosition.copy(currentPosition);
    previousRotation.copy(currentRotation);
    Object.assign(lastTilt, physics.tilt);
  };
  const publish = () => options.onState({ ...physics.state });
  const reset = () => {
    physics.reset();
    sync();
    publish();
  };
  const keys = keyboard(reset);
  sync();
  publish();
  let frame = 0;
  let lastTime = performance.now();
  let lastPublish = lastTime;
  let accumulator = 0;
  const tick = (now: number) => {
    accumulator += Math.min((now - lastTime) / 1000, 0.1);
    lastTime = now;
    const status = physics.state.status;
    while (accumulator >= stepSeconds) {
      previousPosition.copy(currentPosition);
      previousRotation.copy(currentRotation);
      Object.assign(lastTilt, physics.tilt);
      physics.step(keys.active() ? keys.tilt() : options.readInput(), options.maxTilt());
      copyMarble();
      accumulator -= stepSeconds;
    }
    const alpha = accumulator / stepSeconds;
    displayPosition.lerpVectors(previousPosition, currentPosition, alpha);
    displayRotation.slerpQuaternions(previousRotation, currentRotation, alpha);
    scene.render(displayPosition, displayRotation, {
      pitch: lastTilt.pitch + (physics.tilt.pitch - lastTilt.pitch) * alpha,
      roll: lastTilt.roll + (physics.tilt.roll - lastTilt.roll) * alpha,
    });
    if (status !== physics.state.status || (physics.state.status === 'playing' && now - lastPublish >= 100)) {
      publish();
      lastPublish = now;
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    keys.dispose();
    scene.dispose();
    physics.dispose();
  }, { once: true });
  return { reset };
}
