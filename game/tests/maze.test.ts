import assert from 'node:assert/strict';
import test from 'node:test';
import { center, columns, exit, neighbors, rows, start, type Cell } from '../src/game/maze.ts';
import { createPhysics, neutral, stepSeconds } from '../src/game/physics.ts';

function findRoute() {
  const visited = new Set<string>();
  let edges = 0;
  let solution: Cell[] = [];
  function visit(cell: Cell, path: Cell[]) {
    if (visited.has(cell.join())) return;
    visited.add(cell.join());
    const next = [...path, cell];
    if (cell.join() === exit.join()) solution = next;
    const adjacent = neighbors(cell);
    edges += adjacent.length;
    adjacent.forEach(neighbor => visit(neighbor, next));
  }
  visit(start, []);
  assert.equal(visited.size, columns * rows);
  assert.equal(edges / 2, visited.size - 1);
  assert.ok(solution.length > 15);
  return solution;
}

test('all cells connect and the maze has exactly one route to the exit', () => { findRoute(); });

test('fixed-step physics can roll through the complete route and reset', async () => {
  const game = await createPhysics();
  try {
    const effects: string[] = [];
    game.onEffect = effect => effects.push(effect);
    for (let index = 0; index < 120; index++) game.step(neutral);
    assert.equal(game.state.status, 'ready');
    const clamp = (value: number) => Math.max(-1, Math.min(1, value));
    for (const cell of findRoute().slice(1)) {
      const target = center(cell);
      let reached = false;
      for (let index = 0; index < 900; index++) {
        const position = game.marble.translation();
        const velocity = game.marble.linvel();
        const x = target.x - position.x;
        const z = target.z - position.z;
        if (Math.hypot(x, z) < 0.12 && Math.hypot(velocity.x, velocity.z) < 0.35 || effects.includes('exit')) {
          reached = true;
          break;
        }
        game.step({ pitch: clamp(-1.7 * z + 1.65 * velocity.z), roll: clamp(1.7 * x - 1.65 * velocity.x) });
      }
      assert.ok(reached, 'could not roll to ' + cell.join(','));
    }
    assert.equal(game.state.status, 'completed');
    assert.ok(game.state.elapsedTime > stepSeconds);
    assert.equal(effects.at(-1), 'exit');
    const finalTime = game.state.elapsedTime;
    for (let index = 0; index < 120; index++) game.step({ pitch: 1, roll: 1 });
    assert.equal(game.state.elapsedTime, finalTime);
    assert.ok(Math.hypot(game.tilt.pitch, game.tilt.roll) < 0.001);
    game.reset();
    assert.deepEqual(game.state, { status: 'ready', elapsedTime: 0 });
    assert.equal(effects.at(-1), 'reset');
    assert.equal(game.marble.linvel().x, 0);
  } finally {
    game.dispose();
  }
});

test('boundary contact stops the marble and reports a throttled impact', async () => {
  const game = await createPhysics();
  try {
    const collisions: number[] = [];
    game.onEffect = (effect, intensity) => { if (effect === 'collision') collisions.push(intensity); };
    for (let index = 0; index < 240; index++) game.step({ pitch: 0, roll: -1 });
    const position = game.marble.translation();
    assert.ok(position.x < center(start).x - 0.2);
    assert.ok(position.x > center(start).x - 0.55);
    assert.ok(collisions.length > 0 && collisions.length < 4);
    assert.ok(collisions.every(intensity => intensity >= 0.18 && intensity <= 1));
    for (let index = 0; index < 120; index++) game.step(neutral);
    assert.ok(Math.abs(game.tilt.roll) < 0.001);
  } finally {
    game.dispose();
  }
});
