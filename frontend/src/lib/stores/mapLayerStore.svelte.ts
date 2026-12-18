// src/lib/stores/mapLayerStore.svelte.ts
// Multi-floor Z-level scene manager, active floor tracking & persistent per-floor fog masks

import type { GridConfig } from '../services/gridCalibration';
import { safeStorageGetItem, safeStorageRemoveItem, safeStorageSetItem } from '../utils/safeStorage';

export const FLOOR_FOG_STORAGE_KEY = 'vtt_floor_fog_masks_v1';

export interface MapFloor {
  id: string;
  name: string;
  elevationFt: number;
  assetUrl: string;
  gridConfig: GridConfig;
  wallPolygons: number[][];
  fogExplored?: string[];
}

class MapLayerStore {
  floors = $state<MapFloor[]>([]);
  activeFloorIndex = $state<number>(0);
  private floorFogMap = new Map<string, string[]>();

  activeFloor = $derived(this.floors[this.activeFloorIndex] ?? null);

  constructor() {
    this.hydratePersistedFogs();
  }

  hydratePersistedFogs(): void {
    const raw = safeStorageGetItem(FLOOR_FOG_STORAGE_KEY);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [floorId, cells] of Object.entries(parsed)) {
          if (typeof floorId === 'string' && Array.isArray(cells)) {
            this.floorFogMap.set(
              floorId,
              cells.filter((c): c is string => typeof c === 'string')
            );
          }
        }
      }
    } catch {
      // ignore corrupt persisted floor fog
    }
  }

  private persistFloorFogs(): void {
    const payload: Record<string, string[]> = {};
    for (const [k, v] of this.floorFogMap.entries()) {
      payload[k] = v;
    }
    safeStorageSetItem(FLOOR_FOG_STORAGE_KEY, JSON.stringify(payload));
  }

  resetPersistedFloorFogs(): void {
    this.floorFogMap.clear();
    safeStorageRemoveItem(FLOOR_FOG_STORAGE_KEY);
  }

  saveFloorFog(floorId: string, fog: string[]) {
    if (!floorId) return;
    this.floorFogMap.set(floorId, [...fog]);
    const target = this.floors.find((f) => f.id === floorId);
    if (target) {
      target.fogExplored = [...fog];
    }
    this.persistFloorFogs();
  }

  getFloorFog(floorId: string): string[] {
    if (!floorId) return [];
    return this.floorFogMap.get(floorId) ?? this.floors.find((f) => f.id === floorId)?.fogExplored ?? [];
  }

  addFloor(floor: MapFloor) {
    const previousFloorId = this.floors[this.activeFloorIndex]?.id ?? null;
    this.floors.push(floor);
    if (floor.fogExplored) {
      this.floorFogMap.set(floor.id, [...floor.fogExplored]);
      this.persistFloorFogs();
    }
    this.activeFloorIndex = this.floors.length - 1;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('map:floor-changed', {
          detail: { ...floor, floor, previousFloorId },
        })
      );
    }
  }

  setFloor(index: number) {
    if (index >= 0 && index < this.floors.length) {
      const previousFloorId = this.floors[this.activeFloorIndex]?.id ?? null;
      this.activeFloorIndex = index;
      const floor = this.floors[index];
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('map:floor-changed', {
            detail: { ...floor, floor, previousFloorId },
          })
        );
      }
    }
  }

  removeFloor(index: number) {
    if (index >= 0 && index < this.floors.length) {
      const [removed] = this.floors.splice(index, 1);
      if (removed) {
        this.floorFogMap.delete(removed.id);
        this.persistFloorFogs();
      }
      if (this.activeFloorIndex >= this.floors.length) {
        this.activeFloorIndex = Math.max(0, this.floors.length - 1);
      }
    }
  }
}

export const mapLayers = new MapLayerStore();
