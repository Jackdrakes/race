export const columns = 8;
export const rows = 6;
export const cellSize = 1.4;
export const width = columns * cellSize;
export const depth = rows * cellSize;
export const wallThickness = 0.16;
export const wallHeight = 0.43;
export const marbleRadius = 0.24;
export type Cell = readonly [column: number, row: number];

const mainRoute: Cell[] = [
  [0, 5], [0, 3], [2, 3], [2, 5], [4, 5], [4, 2],
  [2, 2], [2, 0], [5, 0], [5, 3], [7, 3], [7, 0],
];
const branches: Cell[][] = [
  [[2, 3], [3, 3], [3, 4]],
  [[2, 5], [1, 5], [1, 4]],
  [[0, 3], [0, 0], [1, 0], [1, 2]],
  [[3, 2], [3, 1], [4, 1]],
  [[5, 0], [6, 0], [6, 2]],
  [[4, 4], [5, 4], [5, 5], [7, 5], [7, 4], [6, 4]],
];
export const start = mainRoute[0];
export const exit = mainRoute[mainRoute.length - 1];

type Wall = { x: number; z: number; width: number; depth: number };
const cellKey = ([column, row]: Cell) => row * columns + column;
const edgeKey = (a: Cell, b: Cell) => [cellKey(a), cellKey(b)].sort((x, y) => x - y).join('/');
const passages = new Set<string>();

for (const route of [mainRoute, ...branches]) {
  for (let index = 1; index < route.length; index++) {
    const [x, z] = route[index];
    let [previousX, previousZ] = route[index - 1];
    while (previousX !== x || previousZ !== z) {
      const nextX = previousX + Math.sign(x - previousX);
      const nextZ = previousZ + Math.sign(z - previousZ);
      passages.add(edgeKey([previousX, previousZ], [nextX, nextZ]));
      previousX = nextX;
      previousZ = nextZ;
    }
  }
}

export function neighbors([x, z]: Cell): Cell[] {
  const candidates: Cell[] = [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]];
  return candidates.filter(([nx, nz]) => nx >= 0 && nx < columns && nz >= 0 && nz < rows
    && passages.has(edgeKey([x, z], [nx, nz])));
}

export function center([x, z]: Cell) {
  return { x: (x + 0.5) * cellSize - width / 2, z: (z + 0.5) * cellSize - depth / 2 };
}

export const walls: Wall[] = [];
for (let column = 0; column <= columns; column++) {
  for (let row = 0; row < rows; row++) {
    if (column > 0 && column < columns && passages.has(edgeKey([column - 1, row], [column, row]))) continue;
    walls.push({ x: column * cellSize - width / 2, z: center([0, row]).z,
      width: wallThickness, depth: cellSize + wallThickness });
  }
}
for (let row = 0; row <= rows; row++) {
  for (let column = 0; column < columns; column++) {
    if (row > 0 && row < rows && passages.has(edgeKey([column, row - 1], [column, row]))) continue;
    walls.push({ x: center([column, 0]).x, z: row * cellSize - depth / 2,
      width: cellSize + wallThickness, depth: wallThickness });
  }
}
