import type { AgentVisualState } from './types';

export interface StatusConfig {
  isActive: boolean;
  animationType: 'typing' | 'reading' | null;
  bubbleType: string | null;
  labelColor: string;
}

export function mapStatus(status: AgentVisualState['status']): StatusConfig {
  switch (status) {
    case 'idle':
      return { isActive: false, animationType: null, bubbleType: null, labelColor: '#888888' };
    case 'thinking':
      return { isActive: true, animationType: 'typing', bubbleType: 'thinking', labelColor: '#4488CC' };
    case 'writing':
      return { isActive: true, animationType: 'typing', bubbleType: null, labelColor: '#CCA700' };
    case 'reading':
      return { isActive: true, animationType: 'reading', bubbleType: null, labelColor: '#44BB66' };
    case 'running':
      return { isActive: true, animationType: 'typing', bubbleType: 'running', labelColor: '#44AABB' };
    case 'waiting':
      return { isActive: true, animationType: null, bubbleType: 'waiting', labelColor: '#CC8800' };
    case 'error':
      return { isActive: true, animationType: null, bubbleType: 'error', labelColor: '#CC4444' };
    case 'reviewing':
      return { isActive: true, animationType: 'reading', bubbleType: 'reviewing', labelColor: '#8844CC' };
    case 'testing':
      return { isActive: true, animationType: 'typing', bubbleType: 'testing', labelColor: '#44AA88' };
    default:
      return { isActive: false, animationType: null, bubbleType: null, labelColor: '#888888' };
  }
}
