import RAPIER from '@dimforge/rapier3d-compat';
import { center, depth, exit, marbleRadius, start, wallHeight, walls, width } from './maze.ts';

export const stepSeconds = 1 / 120;
export const defaultMaxTilt = 15;
export type Tilt = { pitch: number; roll: number };
export type GameState = { status: 'ready' | 'playing' | 'completed'; elapsedTime: number };
export type GameEffect = 'collision' | 'exit' | 'reset';
export const neutral: Tilt = { pitch: 0, roll: 0 };
const gravity = 9.81;

export class MazePhysics {
  readonly world = new RAPIER.World({ x: 0, y: -gravity, z: 0 });
  readonly marble: RAPIER.RigidBody;
  private readonly contacts = new RAPIER.EventQueue(true);
  private readonly marbleCollider: number;
  private readonly wallColliders = new Set<number>();
  private nextCollision = 0;
  state: GameState = { status: 'ready', elapsedTime: 0 };
  tilt: Tilt = { ...neutral };
  onEffect?: (effect: GameEffect, intensity: number, sharpness: number) => void;

  constructor() {
    this.world.timestep = stepSeconds;
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(width / 2 + 0.18, 0.17, depth / 2 + 0.18)
      .setTranslation(0, -0.17, 0).setFriction(0.8));
    for (const wall of walls) {
      const collider = this.world.createCollider(RAPIER.ColliderDesc.cuboid(wall.width / 2, wallHeight / 2, wall.depth / 2)
        .setTranslation(wall.x, wallHeight / 2, wall.z).setFriction(0.22).setRestitution(0.2));
      this.wallColliders.add(collider.handle);
    }
    const position = center(start);
    this.marble = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, marbleRadius + 0.005, position.z)
      .setLinearDamping(0.48).setAngularDamping(0.36).setCcdEnabled(true).setCanSleep(false));
    this.marbleCollider = this.world.createCollider(RAPIER.ColliderDesc.ball(marbleRadius)
      .setFriction(0.75).setRestitution(0.16)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS), this.marble).handle;
  }

  step(input: Tilt, maxTilt = defaultMaxTilt) {
    if (this.state.status === 'ready' && Math.hypot(input.pitch, input.roll) > 0.035) {
      this.state = { status: 'playing', elapsedTime: 0 };
    }
    if (this.state.status === 'playing') this.state.elapsedTime += stepSeconds;
    const limit = Math.min(22, Math.max(6, maxTilt)) * Math.PI / 180;
    const blend = 1 - Math.exp(-stepSeconds * 12);
    const targetTilt = this.state.status === 'completed' ? neutral : input;
    this.tilt.pitch += (targetTilt.pitch * limit - this.tilt.pitch) * blend;
    this.tilt.roll += (targetTilt.roll * limit - this.tilt.roll) * blend;
    if (this.state.status === 'completed') return;
    const { pitch, roll } = this.tilt;
    // Inverse of the rendered board rotation, in XYZ Euler order.
    this.world.gravity = {
      x: gravity * Math.sin(roll) * Math.cos(pitch),
      y: -gravity * Math.cos(roll) * Math.cos(pitch),
      z: -gravity * Math.sin(pitch),
    };
    const velocity = this.marble.linvel();
    const speed = Math.hypot(velocity.x, velocity.z);
    this.world.step(this.contacts);
    this.contacts.drainCollisionEvents((first, second, started) => {
      const wall = first === this.marbleCollider ? second : first;
      if (!started || (first !== this.marbleCollider && second !== this.marbleCollider)
        || !this.wallColliders.has(wall) || speed < 0.5 || this.state.elapsedTime < this.nextCollision) return;
      this.world.contactPair(this.world.getCollider(this.marbleCollider), this.world.getCollider(wall), manifold => {
        const normal = manifold.normal();
        const impact = Math.abs(velocity.x * normal.x + velocity.z * normal.z);
        if (impact < 0.5 || this.state.elapsedTime < this.nextCollision) return;
        const intensity = Math.min(1, Math.max(0.18, impact / 3.3));
        this.nextCollision = this.state.elapsedTime + 0.12;
        this.onEffect?.('collision', intensity, 0.24 + 0.58 * intensity);
      });
    });

    const position = this.marble.translation();
    const target = center(exit);
    if (this.state.status === 'playing' && Math.hypot(position.x - target.x, position.z - target.z) < 0.37) {
      this.state.status = 'completed';
      this.onEffect?.('exit', 1, 0.75);
    }
  }

  reset() {
    const position = center(start);
    this.marble.setTranslation({ ...position, y: marbleRadius + 0.005 }, true);
    this.marble.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    this.marble.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.marble.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.contacts.clear();
    this.state = { status: 'ready', elapsedTime: 0 };
    this.tilt = { ...neutral };
    this.nextCollision = 0;
    this.onEffect?.('reset', 0.55, 0.4);
  }

  dispose() {
    this.contacts.free();
    this.world.free();
  }
}

let rapierReady: Promise<void> | undefined;
export async function createPhysics() {
  rapierReady ??= RAPIER.init();
  await rapierReady;
  return new MazePhysics();
}
