import type { OfficeLayout, FloorColor } from '../types';

const W = 0;   // WALL
const F = 7;   // FLOOR_7
const V = 255; // VOID

const WALL_COLOR: FloorColor = { h: 214, s: 30, b: -100, c: -55 };
const FLOOR_COLOR: FloorColor = { h: 25, s: 48, b: -43, c: -88 };

const tiles = [
  V,V,V,V,V,V,V,V,V,V,V,V,V,V,
  W,W,W,W,W,W,W,W,W,W,W,W,W,V,
  W,F,F,F,F,F,F,F,F,F,F,F,W,V,
  W,F,F,F,F,F,F,F,F,F,F,F,W,V,
  W,F,F,F,F,F,F,F,F,F,F,F,W,V,
  W,F,F,F,F,F,F,F,F,F,F,F,W,V,
  W,F,F,F,F,F,F,F,F,F,F,F,W,V,
  W,F,F,F,F,F,F,F,F,F,F,F,W,V,
  W,F,F,F,F,F,F,F,F,F,F,F,W,V,
  V,V,V,V,V,V,V,V,V,V,V,V,V,V,
];

const tileColors = tiles.map(t => {
  if (t === W) return WALL_COLOR;
  if (t === V) return null;
  return FLOOR_COLOR;
});

export const DEFAULT_LAYOUT: OfficeLayout = {
  version: 1,
  cols: 14,
  rows: 10,
  tiles: tiles as any,
  tileColors,
  furniture: [
    // Row 1: 4 workstations facing down
    { uid: 'desk-1', type: 'DESK_FRONT', col: 1, row: 2 },
    { uid: 'chair-1', type: 'WOODEN_CHAIR_FRONT', col: 2, row: 3 },
    { uid: 'pc-1', type: 'PC_FRONT_OFF', col: 2, row: 2 },

    { uid: 'desk-2', type: 'DESK_FRONT', col: 4, row: 2 },
    { uid: 'chair-2', type: 'WOODEN_CHAIR_FRONT', col: 5, row: 3 },
    { uid: 'pc-2', type: 'PC_FRONT_OFF', col: 5, row: 2 },

    { uid: 'desk-3', type: 'DESK_FRONT', col: 7, row: 2 },
    { uid: 'chair-3', type: 'WOODEN_CHAIR_FRONT', col: 8, row: 3 },
    { uid: 'pc-3', type: 'PC_FRONT_OFF', col: 8, row: 2 },

    { uid: 'desk-4', type: 'DESK_FRONT', col: 10, row: 2 },
    { uid: 'chair-4', type: 'WOODEN_CHAIR_FRONT', col: 11, row: 3 },
    { uid: 'pc-4', type: 'PC_FRONT_OFF', col: 11, row: 2 },

    // Row 2: 4 workstations facing down
    { uid: 'desk-5', type: 'DESK_FRONT', col: 1, row: 5 },
    { uid: 'chair-5', type: 'WOODEN_CHAIR_FRONT', col: 2, row: 6 },
    { uid: 'pc-5', type: 'PC_FRONT_OFF', col: 2, row: 5 },

    { uid: 'desk-6', type: 'DESK_FRONT', col: 4, row: 5 },
    { uid: 'chair-6', type: 'WOODEN_CHAIR_FRONT', col: 5, row: 6 },
    { uid: 'pc-6', type: 'PC_FRONT_OFF', col: 5, row: 5 },

    { uid: 'desk-7', type: 'DESK_FRONT', col: 7, row: 5 },
    { uid: 'chair-7', type: 'WOODEN_CHAIR_FRONT', col: 8, row: 6 },
    { uid: 'pc-7', type: 'PC_FRONT_OFF', col: 8, row: 5 },

    { uid: 'desk-8', type: 'DESK_FRONT', col: 10, row: 5 },
    { uid: 'chair-8', type: 'WOODEN_CHAIR_FRONT', col: 11, row: 6 },
    { uid: 'pc-8', type: 'PC_FRONT_OFF', col: 11, row: 5 },

    // Decor
    { uid: 'plant-1', type: 'PLANT', col: 1, row: 8 },
    { uid: 'plant-2', type: 'PLANT', col: 11, row: 8 },
    { uid: 'bookshelf-1', type: 'BOOKSHELF', col: 5, row: 1 },
    { uid: 'bookshelf-2', type: 'BOOKSHELF', col: 8, row: 1 },
  ],
};
