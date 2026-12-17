/**
 * Bounded circular Undo/Redo ring buffer (capacity default: 50).
 * Pushing when full overwrites the oldest slot in O(1) and drops any redo branch.
 */
export class UndoRedoRingBuffer<T> {
  readonly capacity: number;
  private slots: (T | undefined)[];
  private head = 0; // index of oldest entry
  private count = 0; // valid entries from head forward (undoCount + redoCount)
  private cursor = 0; // number of active undoable entries from head (0..count)

  constructor(capacity = 50) {
    this.capacity = Math.max(1, Math.floor(capacity));
    this.slots = new Array(this.capacity);
  }

  private slotIndex(offset: number): number {
    return (this.head + offset) % this.capacity;
  }

  push(entry: T): void {
    // Drop redo branch beyond current cursor
    for (let offset = this.cursor; offset < this.count; offset++) {
      this.slots[this.slotIndex(offset)] = undefined;
    }
    this.count = this.cursor;

    if (this.count < this.capacity) {
      this.slots[this.slotIndex(this.count)] = entry;
      this.count++;
      this.cursor = this.count;
      return;
    }

    // Ring is full: overwrite oldest slot and advance head
    this.slots[this.head] = entry;
    this.head = (this.head + 1) % this.capacity;
    this.count = this.capacity;
    this.cursor = this.capacity;
  }

  undo(): T | undefined {
    if (this.cursor === 0) return undefined;
    this.cursor--;
    return this.slots[this.slotIndex(this.cursor)];
  }

  redo(): T | undefined {
    if (this.cursor >= this.count) return undefined;
    const entry = this.slots[this.slotIndex(this.cursor)];
    this.cursor++;
    return entry;
  }

  canUndo(): boolean {
    return this.cursor > 0;
  }

  canRedo(): boolean {
    return this.cursor < this.count;
  }

  undoCount(): number {
    return this.cursor;
  }

  redoCount(): number {
    return this.count - this.cursor;
  }

  peekUndo(): T | undefined {
    if (this.cursor === 0) return undefined;
    return this.slots[this.slotIndex(this.cursor - 1)];
  }

  peekRedo(): T | undefined {
    if (this.cursor >= this.count) return undefined;
    return this.slots[this.slotIndex(this.cursor)];
  }

  /** Most-recent first, matching stack UI ordering. */
  toUndoArray(): T[] {
    const out: T[] = [];
    for (let offset = this.cursor - 1; offset >= 0; offset--) {
      const entry = this.slots[this.slotIndex(offset)];
      if (entry !== undefined) out.push(entry);
    }
    return out;
  }

  /** Next-to-redo first. */
  toRedoArray(): T[] {
    const out: T[] = [];
    for (let offset = this.cursor; offset < this.count; offset++) {
      const entry = this.slots[this.slotIndex(offset)];
      if (entry !== undefined) out.push(entry);
    }
    return out;
  }

  clear(): void {
    this.slots = new Array(this.capacity);
    this.head = 0;
    this.count = 0;
    this.cursor = 0;
  }
}
