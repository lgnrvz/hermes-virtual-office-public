import { GRID_COLS, GRID_ROWS, type GridPoint } from './officeLayout';

interface PathNode {
  x: number;
  y: number;
  g: number;
  f: number;
  parent: PathNode | null;
}

const DIRS: GridPoint[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

export function findPath(
  grid: boolean[][],
  start: GridPoint,
  goal: GridPoint
): GridPoint[] {
  const sx = Math.round(start.x);
  const sy = Math.round(start.y);
  const gx = Math.round(goal.x);
  const gy = Math.round(goal.y);

  if (sx === gx && sy === gy) return [];

  if (
    gx < 0 ||
    gx >= GRID_COLS ||
    gy < 0 ||
    gy >= GRID_ROWS ||
    !grid[gy]?.[gx]
  ) {
    return [];
  }

  const key = (x: number, y: number) => `${x},${y}`;
  const open: PathNode[] = [
    {
      x: sx,
      y: sy,
      g: 0,
      f: Math.abs(gx - sx) + Math.abs(gy - sy),
      parent: null,
    },
  ];
  const closed = new Set<string>();
  const bestG = new Map<string, number>();
  bestG.set(key(sx, sy), 0);

  while (open.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) bestIdx = i;
    }
    const current = open.splice(bestIdx, 1)[0];

    if (current.x === gx && current.y === gy) {
      const path: GridPoint[] = [];
      let node: PathNode | null = current;
      while (node && !(node.x === sx && node.y === sy)) {
        path.push({ x: node.x, y: node.y });
        node = node.parent;
      }
      path.reverse();
      return path;
    }

    const cKey = key(current.x, current.y);
    closed.add(cKey);

    for (const d of DIRS) {
      const nx = current.x + d.x;
      const ny = current.y + d.y;
      if (nx < 0 || nx >= GRID_COLS || ny < 0 || ny >= GRID_ROWS) continue;
      if (!grid[ny][nx]) continue;
      const nKey = key(nx, ny);
      if (closed.has(nKey)) continue;

      const ng = current.g + 1;
      const prevG = bestG.get(nKey);
      if (prevG === undefined || ng < prevG) {
        bestG.set(nKey, ng);
        const h = Math.abs(gx - nx) + Math.abs(gy - ny);
        open.push({
          x: nx,
          y: ny,
          g: ng,
          f: ng + h,
          parent: current,
        });
      }
    }
  }

  return [];
}
