import { useRef } from 'react';
import { cn } from '@/lib/utils';
import type { AgentVisualState } from './types';
import { usePixelOfficeEngine } from './usePixelOfficeEngine';

export type { AgentVisualState };

export interface PixelAgentOfficeProps {
  agents: AgentVisualState[];
  className?: string;
  zoom?: number;
  onAgentClick?: (agentId: string) => void;
}

export function PixelAgentOffice({
  agents,
  className,
  zoom,
  onAgentClick,
}: PixelAgentOfficeProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { isLoading, error, handleClick } = usePixelOfficeEngine(canvasRef, agents, {
    zoom,
    onAgentClick,
  });

  return (
    <div className={cn('relative overflow-hidden rounded-lg bg-[#1a1a2e]', className)}>
      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center z-10">
          <div className="text-xs text-muted-foreground animate-pulse">Loading pixel office...</div>
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center z-10">
          <div className="text-xs text-destructive">{error}</div>
        </div>
      )}
      <canvas
        ref={canvasRef}
        onClick={handleClick}
        style={{ display: 'block', width: '100%', height: '100%', cursor: onAgentClick ? 'pointer' : 'default' }}
      />
    </div>
  );
}
