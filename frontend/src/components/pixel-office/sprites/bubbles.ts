import type { SpriteData } from '../types';

interface BubbleSpriteJson {
  palette: Record<string, string>;
  pixels: string[][];
}

function resolveBubbleSprite(data: BubbleSpriteJson): SpriteData {
  return data.pixels.map((row) => row.map((key) => data.palette[key] ?? key));
}

// Thinking bubble: "..." in blue
const thinkingData: BubbleSpriteJson = {
  palette: { "_": "", "B": "#555566", "F": "#EEEEFF", "C": "#4488CC" },
  pixels: [
    ["B","B","B","B","B","B","B","B","B","B","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","F","F","C","F","C","F","C","F","F","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","B","B","B","B","B","B","B","B","B","B"],
    ["_","_","_","_","B","B","B","_","_","_","_"],
    ["_","_","_","_","_","B","_","_","_","_","_"],
    ["_","_","_","_","_","_","_","_","_","_","_"]
  ]
};

// Running bubble: gear icon in cyan
const runningData: BubbleSpriteJson = {
  palette: { "_": "", "B": "#555566", "F": "#EEEEFF", "C": "#44AABB" },
  pixels: [
    ["B","B","B","B","B","B","B","B","B","B","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","F","F","F","C","C","C","F","F","F","B"],
    ["B","F","F","C","F","F","F","C","F","F","B"],
    ["B","F","C","F","F","C","F","F","C","F","B"],
    ["B","F","C","F","C","C","C","F","C","F","B"],
    ["B","F","C","F","F","C","F","F","C","F","B"],
    ["B","F","F","C","F","F","F","C","F","F","B"],
    ["B","F","F","F","C","C","C","F","F","F","B"],
    ["B","B","B","B","B","B","B","B","B","B","B"],
    ["_","_","_","_","B","B","B","_","_","_","_"],
    ["_","_","_","_","_","B","_","_","_","_","_"],
    ["_","_","_","_","_","_","_","_","_","_","_"]
  ]
};

// Error bubble: "!" in red
const errorData: BubbleSpriteJson = {
  palette: { "_": "", "B": "#555566", "F": "#EEEEFF", "R": "#CC4444" },
  pixels: [
    ["B","B","B","B","B","B","B","B","B","B","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","F","F","F","F","R","F","F","F","F","B"],
    ["B","F","F","F","F","R","F","F","F","F","B"],
    ["B","F","F","F","F","R","F","F","F","F","B"],
    ["B","F","F","F","F","R","F","F","F","F","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","F","F","F","F","R","F","F","F","F","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","B","B","B","B","B","B","B","B","B","B"],
    ["_","_","_","_","B","B","B","_","_","_","_"],
    ["_","_","_","_","_","B","_","_","_","_","_"],
    ["_","_","_","_","_","_","_","_","_","_","_"]
  ]
};

// Reviewing bubble: magnifier in purple
const reviewingData: BubbleSpriteJson = {
  palette: { "_": "", "B": "#555566", "F": "#EEEEFF", "P": "#8844CC" },
  pixels: [
    ["B","B","B","B","B","B","B","B","B","B","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","F","F","F","P","P","P","F","F","F","B"],
    ["B","F","F","P","F","F","F","P","F","F","B"],
    ["B","F","F","P","F","F","F","P","F","F","B"],
    ["B","F","F","P","F","F","F","P","F","F","B"],
    ["B","F","F","F","P","P","P","F","F","F","B"],
    ["B","F","F","F","F","F","F","P","F","F","B"],
    ["B","F","F","F","F","F","F","F","P","F","B"],
    ["B","B","B","B","B","B","B","B","B","B","B"],
    ["_","_","_","_","B","B","B","_","_","_","_"],
    ["_","_","_","_","_","B","_","_","_","_","_"],
    ["_","_","_","_","_","_","_","_","_","_","_"]
  ]
};

// Testing bubble: flask in teal
const testingData: BubbleSpriteJson = {
  palette: { "_": "", "B": "#555566", "F": "#EEEEFF", "T": "#44AA88" },
  pixels: [
    ["B","B","B","B","B","B","B","B","B","B","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","F","F","F","T","T","T","F","F","F","B"],
    ["B","F","F","F","F","T","F","F","F","F","B"],
    ["B","F","F","F","F","T","F","F","F","F","B"],
    ["B","F","F","F","T","T","T","F","F","F","B"],
    ["B","F","F","T","F","T","F","T","F","F","B"],
    ["B","F","F","T","T","T","T","T","F","F","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","B","B","B","B","B","B","B","B","B","B"],
    ["_","_","_","_","B","B","B","_","_","_","_"],
    ["_","_","_","_","_","B","_","_","_","_","_"],
    ["_","_","_","_","_","_","_","_","_","_","_"]
  ]
};

// Waiting bubble: hourglass in orange
const waitingData: BubbleSpriteJson = {
  palette: { "_": "", "B": "#555566", "F": "#EEEEFF", "O": "#CC8800" },
  pixels: [
    ["B","B","B","B","B","B","B","B","B","B","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","F","F","O","O","O","O","O","F","F","B"],
    ["B","F","F","F","O","O","O","F","F","F","B"],
    ["B","F","F","F","F","O","F","F","F","F","B"],
    ["B","F","F","F","F","O","F","F","F","F","B"],
    ["B","F","F","F","O","O","O","F","F","F","B"],
    ["B","F","F","O","O","O","O","O","F","F","B"],
    ["B","F","F","F","F","F","F","F","F","F","B"],
    ["B","B","B","B","B","B","B","B","B","B","B"],
    ["_","_","_","_","B","B","B","_","_","_","_"],
    ["_","_","_","_","_","B","_","_","_","_","_"],
    ["_","_","_","_","_","_","_","_","_","_","_"]
  ]
};

export const BUBBLE_THINKING: SpriteData = resolveBubbleSprite(thinkingData);
export const BUBBLE_RUNNING: SpriteData = resolveBubbleSprite(runningData);
export const BUBBLE_ERROR: SpriteData = resolveBubbleSprite(errorData);
export const BUBBLE_REVIEWING: SpriteData = resolveBubbleSprite(reviewingData);
export const BUBBLE_TESTING: SpriteData = resolveBubbleSprite(testingData);
export const BUBBLE_WAITING: SpriteData = resolveBubbleSprite(waitingData);

export function getStatusBubbleSprite(status: string): SpriteData | null {
  switch (status) {
    case 'thinking': return BUBBLE_THINKING;
    case 'running': return BUBBLE_RUNNING;
    case 'error': return BUBBLE_ERROR;
    case 'reviewing': return BUBBLE_REVIEWING;
    case 'testing': return BUBBLE_TESTING;
    case 'waiting': return BUBBLE_WAITING;
    default: return null;
  }
}
