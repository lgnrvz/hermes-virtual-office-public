export const GRID_COLS = 22;
export const GRID_ROWS = 16;

export const LOGICAL_WIDTH = 960;
export const LOGICAL_HEIGHT = 540;
export const TILE_W = 36;
export const TILE_H = 18;
export const ORIGIN_X = 414;
export const ORIGIN_Y = 152;

export type FacingDir = 'se' | 'sw' | 'ne' | 'nw';

export interface GridPoint {
  x: number;
  y: number;
}

export interface DeskStation {
  id: number; // 0 = Boss Corner Desk, 1..8 = Employee Desks
  deskTile: GridPoint;
  chairTile: GridPoint;
  facing: FacingDir;
}

export type ActivitySpotType =
  | 'fridge'
  | 'microwave'
  | 'coffee'
  | 'water'
  | 'dining'
  | 'sofa'
  | 'window'
  | 'bookshelf'
  | 'bathroom_inside'
  | 'bathroom_wait'
  | 'speaker'
  | 'plant'
  | 'roam';

export interface ActivitySpot {
  id: string;
  type: ActivitySpotType;
  tile: GridPoint;
  facing: FacingDir;
  label: string;
  furnitureId?: string;
}

export type FurnitureKind =
  | 'desk'
  | 'boss_desk'
  | 'chair'
  | 'boss_chair'
  | 'bookshelf'
  | 'cabinet'
  | 'fridge'
  | 'microwave_counter'
  | 'coffee_counter'
  | 'water_dispenser'
  | 'dining_table'
  | 'dining_chair'
  | 'sofa'
  | 'lounge_chair'
  | 'tv_stand'
  | 'coffee_table'
  | 'speaker'
  | 'plant'
  | 'trash'
  | 'bathroom_wall'
  | 'bathroom_door'
  | 'bathroom_fixture'
  | 'rug';

export interface FurnitureItem {
  id: string;
  kind: FurnitureKind;
  x: number;
  y: number;
  w?: number;
  h?: number;
  solid: boolean;
  deskId?: number;
  facing?: FacingDir;
}

export const ENTRY_SPAWN_TILE: GridPoint = { x: 18, y: 12 };
export const ENTRY_FLOOR_TILE: GridPoint = { x: 17, y: 12 };

export const BOSS_STATION: DeskStation = {
  id: 0,
  deskTile: { x: 2, y: 2 },
  chairTile: { x: 1, y: 2 },
  facing: 'se',
};

// Oriented at the exact same angle as the Boss Orchestrator: chair at (x - 1, y) facing 'se' toward desk at (x, y)
export const DESK_STATIONS: DeskStation[] = [
  // Column 1 (left workspace bank)
  { id: 1, deskTile: { x: 5, y: 5 }, chairTile: { x: 4, y: 5 }, facing: 'se' },
  { id: 2, deskTile: { x: 5, y: 7 }, chairTile: { x: 4, y: 7 }, facing: 'se' },
  { id: 3, deskTile: { x: 5, y: 9 }, chairTile: { x: 4, y: 9 }, facing: 'se' },
  { id: 4, deskTile: { x: 5, y: 11 }, chairTile: { x: 4, y: 11 }, facing: 'se' },
  // Column 2 (right workspace bank)
  { id: 5, deskTile: { x: 10, y: 5 }, chairTile: { x: 9, y: 5 }, facing: 'se' },
  { id: 6, deskTile: { x: 10, y: 7 }, chairTile: { x: 9, y: 7 }, facing: 'se' },
  { id: 7, deskTile: { x: 10, y: 9 }, chairTile: { x: 9, y: 9 }, facing: 'se' },
  { id: 8, deskTile: { x: 10, y: 11 }, chairTile: { x: 9, y: 11 }, facing: 'se' },
];

export const FURNITURE_ITEMS: FurnitureItem[] = [
  // Woven Lounge Rug & Boss Corner Rug (non-solid floor layers)
  { id: 'boss_rug', kind: 'rug', x: 1, y: 1, w: 3, h: 3, solid: false },
  { id: 'lounge_rug', kind: 'rug', x: 14, y: 10, w: 6, h: 5, solid: false },

  // Boss (Hermes) Corner Desk & Chair at (0,0) corner
  { id: 'boss_chair', kind: 'boss_chair', x: 1, y: 2, solid: false, deskId: 0, facing: 'se' },
  { id: 'boss_desk', kind: 'boss_desk', x: 2, y: 2, solid: true, deskId: 0, facing: 'se' },

  // Bookshelves & Filing Cabinets
  { id: 'bookshelf_1', kind: 'bookshelf', x: 1, y: 1, solid: true },
  { id: 'bookshelf_2', kind: 'bookshelf', x: 5, y: 1, solid: true },
  { id: 'cabinet_1', kind: 'cabinet', x: 1, y: 6, solid: true },
  { id: 'bookshelf_3', kind: 'bookshelf', x: 2, y: 14, solid: true },
  { id: 'cabinet_2', kind: 'cabinet', x: 3, y: 14, solid: true },

  // Kitchenette along back-right wall (gy = 1)
  { id: 'coffee_counter', kind: 'coffee_counter', x: 8, y: 1, solid: true },
  { id: 'microwave_counter', kind: 'microwave_counter', x: 9, y: 1, solid: true },
  { id: 'kitchen_counter_mid', kind: 'cabinet', x: 10, y: 1, solid: true },
  { id: 'fridge_main', kind: 'fridge', x: 12, y: 1, solid: true },
  { id: 'water_dispenser', kind: 'water_dispenser', x: 14, y: 1, solid: true },

  // Bathroom enclosure (gx = 17..21, gy = 0..3) with visible front-facing door at (19, 3)
  { id: 'bath_wall_1', kind: 'bathroom_wall', x: 17, y: 0, solid: true },
  { id: 'bath_wall_2', kind: 'bathroom_wall', x: 17, y: 1, solid: true },
  { id: 'bath_wall_2b', kind: 'bathroom_wall', x: 17, y: 2, solid: true },
  { id: 'bath_wall_3', kind: 'bathroom_wall', x: 17, y: 3, solid: true },
  { id: 'bath_wall_4', kind: 'bathroom_wall', x: 18, y: 3, solid: true },
  { id: 'bath_door', kind: 'bathroom_door', x: 19, y: 3, solid: false },
  { id: 'bath_wall_6', kind: 'bathroom_wall', x: 20, y: 3, solid: true },
  { id: 'bath_wall_7', kind: 'bathroom_wall', x: 21, y: 3, solid: true },
  { id: 'bath_fixture', kind: 'bathroom_fixture', x: 20, y: 1, solid: true },

  // 8 Workstations (same orientation as Boss Orchestrator)
  ...DESK_STATIONS.flatMap((d): FurnitureItem[] => [
    { id: `desk_${d.id}`, kind: 'desk', x: d.deskTile.x, y: d.deskTile.y, solid: true, deskId: d.id, facing: d.facing },
    { id: `chair_${d.id}`, kind: 'chair', x: d.chairTile.x, y: d.chairTile.y, solid: false, deskId: d.id, facing: d.facing },
  ]),

  // Kitchen trash bin tucked along back wall
  { id: 'trash_kitchen', kind: 'trash', x: 15, y: 1, solid: true },

  // Animated Studio Speaker in the opposite lounge corner
  { id: 'studio_speaker', kind: 'speaker', x: 20, y: 13, solid: true },

  // Expanded Dining area (3-tile table + 6 chairs)
  { id: 'dining_table_1', kind: 'dining_table', x: 15, y: 5, solid: true },
  { id: 'dining_table_2', kind: 'dining_table', x: 15, y: 6, solid: true },
  { id: 'dining_table_3', kind: 'dining_table', x: 15, y: 7, solid: true },
  { id: 'dining_chair_1', kind: 'dining_chair', x: 14, y: 5, solid: false, facing: 'se' },
  { id: 'dining_chair_2', kind: 'dining_chair', x: 14, y: 6, solid: false, facing: 'se' },
  { id: 'dining_chair_3', kind: 'dining_chair', x: 14, y: 7, solid: false, facing: 'se' },
  { id: 'dining_chair_4', kind: 'dining_chair', x: 16, y: 5, solid: false, facing: 'nw' },
  { id: 'dining_chair_5', kind: 'dining_chair', x: 16, y: 6, solid: false, facing: 'nw' },
  { id: 'dining_chair_6', kind: 'dining_chair', x: 16, y: 7, solid: false, facing: 'nw' },

  // Cozy Play / TV Lounge near speaker: 6 seats facing the rear-view TV
  { id: 'sofa_1', kind: 'sofa', x: 15, y: 11, solid: false, facing: 'sw' },
  { id: 'sofa_2', kind: 'sofa', x: 16, y: 11, solid: false, facing: 'sw' },
  { id: 'sofa_3', kind: 'sofa', x: 17, y: 11, solid: false, facing: 'sw' },
  { id: 'lounge_chair_1', kind: 'lounge_chair', x: 14, y: 12, solid: false, facing: 'se' },
  { id: 'lounge_chair_2', kind: 'lounge_chair', x: 14, y: 13, solid: false, facing: 'se' },
  { id: 'lounge_chair_3', kind: 'lounge_chair', x: 18, y: 12, solid: false, facing: 'sw' },
  { id: 'coffee_table', kind: 'coffee_table', x: 16, y: 12, solid: true },
  { id: 'tv_stand', kind: 'tv_stand', x: 16, y: 14, w: 2, h: 1, solid: true },
];

export const ACTIVITY_SPOTS: ActivitySpot[] = [
  // Kitchen interactions
  { id: 'coffee_spot', type: 'coffee', tile: { x: 8, y: 2 }, facing: 'nw', label: 'brewing coffee', furnitureId: 'coffee_counter' },
  { id: 'microwave_spot', type: 'microwave', tile: { x: 9, y: 2 }, facing: 'nw', label: 'using microwave', furnitureId: 'microwave_counter' },
  { id: 'fridge_spot', type: 'fridge', tile: { x: 12, y: 2 }, facing: 'nw', label: 'checking refrigerator', furnitureId: 'fridge_main' },
  { id: 'water_spot', type: 'water', tile: { x: 14, y: 2 }, facing: 'nw', label: 'drinking water', furnitureId: 'water_dispenser' },

  // 6 Dining chairs
  { id: 'dining_1', type: 'dining', tile: { x: 14, y: 5 }, facing: 'se', label: 'eating at dining table' },
  { id: 'dining_2', type: 'dining', tile: { x: 14, y: 6 }, facing: 'se', label: 'eating at dining table' },
  { id: 'dining_3', type: 'dining', tile: { x: 14, y: 7 }, facing: 'se', label: 'eating at dining table' },
  { id: 'dining_4', type: 'dining', tile: { x: 16, y: 5 }, facing: 'nw', label: 'eating at dining table' },
  { id: 'dining_5', type: 'dining', tile: { x: 16, y: 6 }, facing: 'nw', label: 'eating at dining table' },
  { id: 'dining_6', type: 'dining', tile: { x: 16, y: 7 }, facing: 'nw', label: 'eating at dining table' },

  // 6 Play / TV Lounge seats near speaker
  { id: 'sofa_left', type: 'sofa', tile: { x: 15, y: 11 }, facing: 'sw', label: 'watching TV in play lounge' },
  { id: 'sofa_mid', type: 'sofa', tile: { x: 16, y: 11 }, facing: 'sw', label: 'watching TV in play lounge' },
  { id: 'sofa_right', type: 'sofa', tile: { x: 17, y: 11 }, facing: 'sw', label: 'watching TV in play lounge' },
  { id: 'lounge_seat_4', type: 'sofa', tile: { x: 14, y: 12 }, facing: 'se', label: 'watching TV in play lounge' },
  { id: 'lounge_seat_5', type: 'sofa', tile: { x: 14, y: 13 }, facing: 'se', label: 'watching TV in play lounge' },
  { id: 'lounge_seat_6', type: 'sofa', tile: { x: 18, y: 12 }, facing: 'sw', label: 'watching TV in play lounge' },

  // Speaker corner
  { id: 'speaker_spot', type: 'speaker', tile: { x: 19, y: 13 }, facing: 'se', label: 'listening to studio music' },

  // Windows & Bookshelves
  { id: 'window_1', type: 'window', tile: { x: 1, y: 3 }, facing: 'sw', label: 'looking out the window' },
  { id: 'window_2', type: 'window', tile: { x: 1, y: 9 }, facing: 'sw', label: 'looking out the window' },
  { id: 'bookshelf_spot_1', type: 'bookshelf', tile: { x: 5, y: 2 }, facing: 'nw', label: 'browsing bookshelf' },
  { id: 'bookshelf_spot_2', type: 'bookshelf', tile: { x: 2, y: 13 }, facing: 'se', label: 'browsing bookshelf' },

  // Bathroom (front door at 19,3 -> inside 19,2 -> wait outside at 19,4)
  { id: 'bathroom_inside', type: 'bathroom_inside', tile: { x: 19, y: 2 }, facing: 'ne', label: 'using bathroom', furnitureId: 'bath_door' },
  { id: 'bathroom_wait', type: 'bathroom_wait', tile: { x: 19, y: 4 }, facing: 'nw', label: 'waiting outside bathroom' },

  // Walkways / Stretching spots
  { id: 'roam_center_1', type: 'roam', tile: { x: 7, y: 4 }, facing: 'se', label: 'taking a short break' },
  { id: 'roam_center_2', type: 'roam', tile: { x: 13, y: 8 }, facing: 'sw', label: 'stretching' },
  { id: 'roam_lounge', type: 'roam', tile: { x: 13, y: 12 }, facing: 'se', label: 'strolling the studio' },
  { id: 'roam_north', type: 'roam', tile: { x: 12, y: 4 }, facing: 'sw', label: 'checking studio notes' },
];

export function buildWalkableGrid(): boolean[][] {
  const grid: boolean[][] = Array.from({ length: GRID_ROWS }, () =>
    Array.from({ length: GRID_COLS }, () => true)
  );

  for (let y = 0; y < GRID_ROWS; y++) {
    grid[y][0] = false;
  }
  for (let x = 0; x < GRID_COLS; x++) {
    grid[0][x] = false;
  }

  for (let y = 1; y <= 2; y++) {
    for (let x = 18; x <= 21; x++) {
      if (!(y === 2 && (x === 18 || x === 19))) {
        grid[y][x] = false;
      }
    }
  }

  for (const item of FURNITURE_ITEMS) {
    if (!item.solid) continue;
    const w = item.w ?? 1;
    const h = item.h ?? 1;
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const gx = item.x + dx;
        const gy = item.y + dy;
        if (gx >= 0 && gx < GRID_COLS && gy >= 0 && gy < GRID_ROWS) {
          grid[gy][gx] = false;
        }
      }
    }
  }

  return grid;
}

export function gridToScreen(gx: number, gy: number): { sx: number; sy: number } {
  return {
    sx: ORIGIN_X + (gx - gy) * (TILE_W / 2),
    sy: ORIGIN_Y + (gx + gy) * (TILE_H / 2),
  };
}

export function screenToGrid(sx: number, sy: number): { gx: number; gy: number } {
  const dx = (sx - ORIGIN_X) / (TILE_W / 2);
  const dy = (sy - ORIGIN_Y) / (TILE_H / 2);
  return {
    gx: (dx + dy) / 2,
    gy: (dy - dx) / 2,
  };
}
