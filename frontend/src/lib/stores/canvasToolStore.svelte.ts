// frontend/src/lib/stores/canvasToolStore.svelte.ts
// Central Svelte 5 rune store managing tactical battlemat active tools and drawing parameters.

import { createRuneStore } from '../utils/runeStore.svelte';

export type CanvasTool = 'select' | 'wall' | 'polygon' | 'brush' | 'fog_reveal' | 'fog_shroud';

export interface CanvasToolSettings {
  brushColor: string;
  brushAlpha: number;
  brushWidth: number;
  snapToGrid: boolean;
  wallsVisible: boolean;
}

const defaultSettings: CanvasToolSettings = {
  brushColor: '#ffffff',
  brushAlpha: 0.85,
  brushWidth: 4,
  snapToGrid: true,
  wallsVisible: true,
};

export const activeCanvasTool = createRuneStore<CanvasTool>('select');
export const canvasToolSettings = createRuneStore<CanvasToolSettings>(defaultSettings);

export const canvasToolStore = {
  get current(): CanvasTool {
    return activeCanvasTool.current;
  },
  subscribe: activeCanvasTool.subscribe,
  set: (tool: CanvasTool) => activeCanvasTool.set(tool),
  get: (): CanvasTool => activeCanvasTool.current,
  setTool: (tool: CanvasTool) => activeCanvasTool.set(tool),
  updateSettings: (patch: Partial<CanvasToolSettings>) => {
    canvasToolSettings.update((s) => ({ ...s, ...patch }));
  },
  getSettings: (): CanvasToolSettings => canvasToolSettings.current,
};
