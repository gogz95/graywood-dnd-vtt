// frontend/src/lib/stores/historyStore.svelte.ts
// Deterministic Combat & Tactical Action Undo/Redo Time Machine

import { UndoRedoRingBuffer } from '../utils/undoRedoRingBuffer';

function emitHistoryWs(type: 'HISTORY_UNDO' | 'HISTORY_REDO', payload: Record<string, unknown>) {
  void import('../../stores/websocketStore').then(({ sendWsEvent }) => {
    sendWsEvent(type, payload);
  });
}

export interface GameActionCommand {
  id: string;
  label: string;
  timestamp: number;
  undo: () => void;
  redo: () => void;
  revertedStatePayload?: unknown;
}

export class HistoryStore {
  readonly maxHistory = 50;
  private readonly ring = new UndoRedoRingBuffer<GameActionCommand>(50);
  undoStack = $state<GameActionCommand[]>([]);
  redoStack = $state<GameActionCommand[]>([]);
  canUndo = $derived(this.undoStack.length > 0);
  canRedo = $derived(this.redoStack.length > 0);
  undoCount = $derived(this.undoStack.length);
  redoCount = $derived(this.redoStack.length);
  lastUndoLabel = $derived(this.undoStack[0]?.label ?? null);
  lastRedoLabel = $derived(this.redoStack[0]?.label ?? null);
  public isApplyingHistory = false;
  private isListening = false;

  constructor() {
    if (typeof window !== 'undefined') {
      this.attachKeyboardListener();
    }
  }

  private syncStacks(): void {
    this.undoStack = this.ring.toUndoArray();
    this.redoStack = this.ring.toRedoArray();
  }

  public recordAction(cmd: GameActionCommand): void {
    if (this.isApplyingHistory) return;
    this.ring.push(cmd);
    this.syncStacks();
  }

  public undo(): boolean {
    const cmd = this.ring.undo();
    if (!cmd) return false;

    this.isApplyingHistory = true;
    try {
      cmd.undo();
      this.syncStacks();

      emitHistoryWs('HISTORY_UNDO', {
        actionId: cmd.id,
        label: cmd.label,
        timestamp: Date.now(),
        payload: cmd.revertedStatePayload
      });
      return true;
    } catch (err) {
      this.ring.redo();
      this.syncStacks();
      console.error(`[HistoryStore] Failed to undo "${cmd.label}":`, err);
      return false;
    } finally {
      this.isApplyingHistory = false;
    }
  }

  public redo(): boolean {
    const cmd = this.ring.redo();
    if (!cmd) return false;

    this.isApplyingHistory = true;
    try {
      cmd.redo();
      this.syncStacks();

      emitHistoryWs('HISTORY_REDO', {
        actionId: cmd.id,
        label: cmd.label,
        timestamp: Date.now()
      });
      return true;
    } catch (err) {
      this.ring.undo();
      this.syncStacks();
      console.error(`[HistoryStore] Failed to redo "${cmd.label}":`, err);
      return false;
    } finally {
      this.isApplyingHistory = false;
    }
  }

  public clear(): void {
    this.ring.clear();
    this.syncStacks();
  }

  public attachKeyboardListener(): () => void {
    if (typeof window === 'undefined' || this.isListening) return () => {};
    this.isListening = true;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept when actively typing in text fields
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      // Only trigger on DM Controller view (skip display/projector/companion views)
      const path = window.location.pathname.toLowerCase();
      const search = window.location.search.toLowerCase();
      if (
        path.startsWith('/display') ||
        path.startsWith('/projector') ||
        path.startsWith('/play') ||
        path.startsWith('/mobile') ||
        search.includes('mode=display')
      ) {
        return;
      }

      const isMac =
        typeof navigator !== 'undefined' &&
        navigator.platform?.toUpperCase().indexOf('MAC') >= 0;
      const modifier = isMac ? e.metaKey : e.ctrlKey;

      if (!modifier) return;

      // Undo: Ctrl+Z or Cmd+Z (without Shift)
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        this.undo();
      }
      // Redo: Ctrl+Y or Cmd+Shift+Z or Ctrl+Shift+Z
      else if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
        e.preventDefault();
        this.redo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      this.isListening = false;
    };
  }
}

export const historyStore = new HistoryStore();

export function recordAction(cmd: GameActionCommand): void {
  historyStore.recordAction(cmd);
}

export function undo(): boolean {
  return historyStore.undo();
}

export function redo(): boolean {
  return historyStore.redo();
}
