import { useEffect, useRef, useState, useCallback } from 'react';
import type { AgentVisualState } from './types';
import { loadPixelOfficeAssets } from './assets/assetLoader';
import { OfficeState } from './engine/officeState';
import { startGameLoop } from './engine/gameLoop';
import { renderFrame } from './engine/renderer';
import { ZOOM_DEFAULT_DPR_FACTOR, CHARACTER_HIT_HALF_WIDTH, CHARACTER_HIT_HEIGHT, CHARACTER_SITTING_OFFSET_PX } from './constants';
import { CharacterState, TILE_SIZE } from './types';

export function usePixelOfficeEngine(
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  agents: AgentVisualState[],
  options: {
    zoom?: number;
    onAgentClick?: (id: string) => void;
  } = {},
) {
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const officeRef = useRef<OfficeState | null>(null);
  const stopLoopRef = useRef<(() => void) | null>(null);
  const agentsRef = useRef(agents);
  agentsRef.current = agents;

  const zoomRef = useRef(options.zoom ?? Math.max(1, Math.round(ZOOM_DEFAULT_DPR_FACTOR * (typeof window !== 'undefined' ? window.devicePixelRatio : 1))));

  // Initialize engine
  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        await loadPixelOfficeAssets();
        if (cancelled) return;

        const office = new OfficeState();
        officeRef.current = office;

        // Sync initial agents
        office.syncAgents(agentsRef.current);

        const canvas = canvasRef.current;
        if (!canvas) return;

        // Set up canvas sizing
        const resizeCanvas = () => {
          const rect = canvas.parentElement?.getBoundingClientRect();
          if (!rect) return;
          const dpr = window.devicePixelRatio || 1;
          canvas.width = Math.round(rect.width * dpr);
          canvas.height = Math.round(rect.height * dpr);
          canvas.style.width = `${rect.width}px`;
          canvas.style.height = `${rect.height}px`;
        };
        resizeCanvas();

        const ro = new ResizeObserver(resizeCanvas);
        if (canvas.parentElement) ro.observe(canvas.parentElement);

        // Start game loop
        const stop = startGameLoop(canvas, {
          update: (dt) => office.update(dt),
          render: (ctx) => {
            const zoom = zoomRef.current;
            renderFrame(
              ctx,
              canvas.width,
              canvas.height,
              office.tileMap,
              office.furniture,
              office.getCharacters(),
              zoom,
              0, 0,
              office.layout.tileColors,
              office.layout.cols,
              office.layout.rows,
            );
          },
        });

        stopLoopRef.current = () => {
          stop();
          ro.disconnect();
        };

        setIsLoading(false);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load assets');
          setIsLoading(false);
        }
      }
    }

    init();
    return () => {
      cancelled = true;
      stopLoopRef.current?.();
    };
  }, [canvasRef]);

  // Sync agents on change
  useEffect(() => {
    officeRef.current?.syncAgents(agents);
  }, [agents]);

  // Click handler
  const handleClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const office = officeRef.current;
    if (!office || !options.onAgentClick) return;

    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const canvasX = (e.clientX - rect.left) * dpr;
    const canvasY = (e.clientY - rect.top) * dpr;

    const zoom = zoomRef.current;
    const cols = office.layout.cols;
    const rows = office.layout.rows;
    const mapW = cols * TILE_SIZE * zoom;
    const mapH = rows * TILE_SIZE * zoom;
    const offsetX = Math.floor((canvas.width - mapW) / 2);
    const offsetY = Math.floor((canvas.height - mapH) / 2);

    const worldX = (canvasX - offsetX) / zoom;
    const worldY = (canvasY - offsetY) / zoom;

    const numId = office.getCharacterAt(worldX, worldY);
    if (numId !== null) {
      const strId = office.getStringId(numId);
      if (strId) options.onAgentClick(strId);
    }
  }, [canvasRef, options.onAgentClick]);

  return { isLoading, error, handleClick };
}
