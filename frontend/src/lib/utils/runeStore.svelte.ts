// frontend/src/lib/utils/runeStore.svelte.ts
// Svelte 5 rune-backed reactive store helper compatible with .current access and .subscribe() listeners.

export type RuneSubscriber<T> = (value: T) => void;
export type RuneUnsubscriber = () => void;

export interface RuneReadable<T> {
  readonly current: T;
  subscribe(run: RuneSubscriber<T>): RuneUnsubscriber;
}

export interface RuneWritable<T> extends RuneReadable<T> {
  current: T;
  set(value: T): void;
  update(updater: (value: T) => T): void;
}

export function createRuneStore<T>(initial: T): RuneWritable<T> {
  let value = $state<T>(initial);
  const subscribers = new Set<RuneSubscriber<T>>();

  function notify(): void {
    for (const run of Array.from(subscribers)) {
      try {
        run(value);
      } catch (err) {
        console.warn('[RuneStore] Subscriber callback threw:', err);
      }
    }
  }

  return {
    get current(): T {
      return value;
    },
    set current(next: T) {
      value = next;
      notify();
    },
    set(next: T): void {
      value = next;
      notify();
    },
    update(updater: (curr: T) => T): void {
      value = updater(value);
      notify();
    },
    subscribe(run: RuneSubscriber<T>): RuneUnsubscriber {
      subscribers.add(run);
      try {
        run(value);
      } catch (err) {
        console.warn('[RuneStore] Initial subscriber invocation threw:', err);
      }
      return () => {
        subscribers.delete(run);
      };
    },
  };
}
