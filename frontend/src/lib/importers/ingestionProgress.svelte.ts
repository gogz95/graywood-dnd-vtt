// frontend/src/lib/importers/ingestionProgress.svelte.ts
// Svelte 5 rune store tracking active ingestion file progress.

import { createRuneStore } from '../utils/runeStore.svelte';

export interface IngestionProgressState {
  isActive: boolean;
  fileName: string;
  progressPercent: number;
  currentStep: string;
}

export const ingestionProgressStore = createRuneStore<IngestionProgressState>({
  isActive: false,
  fileName: '',
  progressPercent: 0,
  currentStep: '',
});
