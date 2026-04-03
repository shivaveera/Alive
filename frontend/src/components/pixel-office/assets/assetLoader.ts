import { setCharacterTemplates } from '../sprites/spriteData';
import { setFloorSprites } from '../floorTiles';
import { setWallSprites } from '../wallTiles';
import { buildDynamicCatalog } from '../layout/furnitureCatalog';
import {
  PNG_ALPHA_THRESHOLD, CHAR_FRAME_W, CHAR_FRAME_H, CHAR_FRAMES_PER_ROW,
  CHARACTER_DIRECTIONS, FLOOR_TILE_SIZE, WALL_BITMASK_COUNT, WALL_GRID_COLS,
  WALL_PIECE_WIDTH, WALL_PIECE_HEIGHT,
} from '../constants';

interface CharacterDirectionSprites {
  down: string[][][];
  up: string[][][];
  right: string[][][];
}

interface CatalogEntry {
  id: string;
  name: string;
  label: string;
  category: string;
  file: string;
  furniturePath: string;
  width: number;
  height: number;
  footprintW: number;
  footprintH: number;
  isDesk: boolean;
  canPlaceOnWalls: boolean;
  canPlaceOnSurfaces?: boolean;
  backgroundTiles?: number;
  groupId?: string;
  orientation?: string;
  state?: string;
  mirrorSide?: boolean;
  rotationScheme?: string;
  animationGroup?: string;
  frame?: number;
}

interface AssetIndex {
  floors: string[];
  walls: string[];
  characters: string[];
  defaultLayout: string | null;
}

interface DecodedPng {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

function rgbaToHex(r: number, g: number, b: number, a: number): string {
  if (a < PNG_ALPHA_THRESHOLD) return '';
  const rgb = `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`.toUpperCase();
  if (a >= 255) return rgb;
  return `${rgb}${a.toString(16).padStart(2, '0').toUpperCase()}`;
}

function getPixel(data: Uint8ClampedArray, width: number, x: number, y: number): [number, number, number, number] {
  const idx = (y * width + x) * 4;
  return [data[idx], data[idx + 1], data[idx + 2], data[idx + 3]];
}

function readSprite(png: DecodedPng, width: number, height: number, offsetX = 0, offsetY = 0): string[][] {
  const sprite: string[][] = [];
  for (let y = 0; y < height; y++) {
    const row: string[] = [];
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = getPixel(png.data, png.width, offsetX + x, offsetY + y);
      row.push(rgbaToHex(r, g, b, a));
    }
    sprite.push(row);
  }
  return sprite;
}

async function decodePng(url: string): Promise<DecodedPng> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch PNG: ${url} (${res.status})`);
  const blob = await res.blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) { bitmap.close(); throw new Error('Failed to create 2d context'); }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { width: canvas.width, height: canvas.height, data: imageData.data };
}

async function decodeCharacters(base: string, index: AssetIndex): Promise<CharacterDirectionSprites[]> {
  const sprites: CharacterDirectionSprites[] = [];
  for (const relPath of index.characters) {
    const path = relPath.startsWith('characters/') ? relPath : `characters/${relPath}`;
    const png = await decodePng(`${base}${path}`);
    const byDir: CharacterDirectionSprites = { down: [], up: [], right: [] };
    for (let dirIdx = 0; dirIdx < CHARACTER_DIRECTIONS.length; dirIdx++) {
      const dir = CHARACTER_DIRECTIONS[dirIdx];
      const rowOffsetY = dirIdx * CHAR_FRAME_H;
      const frames: string[][][] = [];
      for (let frame = 0; frame < CHAR_FRAMES_PER_ROW; frame++) {
        frames.push(readSprite(png, CHAR_FRAME_W, CHAR_FRAME_H, frame * CHAR_FRAME_W, rowOffsetY));
      }
      byDir[dir] = frames;
    }
    sprites.push(byDir);
  }
  return sprites;
}

async function decodeFloors(base: string, index: AssetIndex): Promise<string[][][]> {
  const floors: string[][][] = [];
  for (const relPath of index.floors) {
    const path = relPath.startsWith('floors/') ? relPath : `floors/${relPath}`;
    const png = await decodePng(`${base}${path}`);
    floors.push(readSprite(png, FLOOR_TILE_SIZE, FLOOR_TILE_SIZE));
  }
  return floors;
}

async function decodeWalls(base: string, index: AssetIndex): Promise<string[][][][]> {
  const wallSets: string[][][][] = [];
  for (const relPath of index.walls) {
    const path = relPath.startsWith('walls/') ? relPath : `walls/${relPath}`;
    const png = await decodePng(`${base}${path}`);
    const set: string[][][] = [];
    for (let mask = 0; mask < WALL_BITMASK_COUNT; mask++) {
      const ox = (mask % WALL_GRID_COLS) * WALL_PIECE_WIDTH;
      const oy = Math.floor(mask / WALL_GRID_COLS) * WALL_PIECE_HEIGHT;
      set.push(readSprite(png, WALL_PIECE_WIDTH, WALL_PIECE_HEIGHT, ox, oy));
    }
    wallSets.push(set);
  }
  return wallSets;
}

async function decodeFurniture(base: string, catalog: CatalogEntry[]): Promise<Record<string, string[][]>> {
  const sprites: Record<string, string[][]> = {};
  for (const entry of catalog) {
    const png = await decodePng(`${base}${entry.furniturePath}`);
    sprites[entry.id] = readSprite(png, entry.width, entry.height);
  }
  return sprites;
}

let loaded = false;

export async function loadPixelOfficeAssets(basePath = '/assets/pixel-office/'): Promise<void> {
  if (loaded) return;

  const [assetIndex, catalog] = await Promise.all([
    fetch(`${basePath}asset-index.json`).then(r => r.json()) as Promise<AssetIndex>,
    fetch(`${basePath}furniture-catalog.json`).then(r => r.json()) as Promise<CatalogEntry[]>,
  ]);

  const [characters, floorSprites, wallSets, furnitureSprites] = await Promise.all([
    decodeCharacters(basePath, assetIndex),
    decodeFloors(basePath, assetIndex),
    decodeWalls(basePath, assetIndex),
    decodeFurniture(basePath, catalog),
  ]);

  setCharacterTemplates(characters);
  setFloorSprites(floorSprites);
  setWallSprites(wallSets);
  buildDynamicCatalog({ catalog, sprites: furnitureSprites });

  loaded = true;
  console.log('[PixelOffice] Assets loaded');
}
