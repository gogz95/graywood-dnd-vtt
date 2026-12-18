// src/lib/stores/mapLayerStore.svelte.ts
// Multi-floor Z-level scene manager and active floor tracking

import type { GridConfig } from '../services/gridCalibration';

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

  saveFloorFog(floorId: string, fog: string[]) {
    if (!floorId) return;
    this.floorFogMap.set(floorId, [...fog]);
    const target = this.floors.find((f) => f.id === floorId);
    if (target) {
      target.fogExplored = [...fog];
    }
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
      }
      if (this.activeFloorIndex >= this.floors.length) {
        this.activeFloorIndex = Math.max(0, this.floors.length - 1);
      }
    }
  }
}

export const mapLayers = new MapLayerStore();
