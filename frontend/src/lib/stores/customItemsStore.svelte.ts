// frontend/src/lib/stores/customItemsStore.svelte.ts
// Svelte 5 rune store backing custom DM-created items.

import { createRuneStore } from '../utils/runeStore.svelte';
import type { CustomItemDefinition } from '../types/item';

export const customItemsStore = createRuneStore<CustomItemDefinition[]>([]);
