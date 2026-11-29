import { useCallback, useSyncExternalStore } from 'react';

export function createRegionPlaybackClock() {
  const elapsed = new Map<string, number>();
  const listeners = new Map<string, Set<() => void>>();
  const set = (id: string, value: number | undefined) => {
    if (elapsed.get(id) === value) return;
    if (value === undefined) elapsed.delete(id);
    else elapsed.set(id, value);
    listeners.get(id)?.forEach(notify => notify());
  };
  return {
    get: (id: string) => elapsed.get(id),
    set,
    clear: () => {
      for (const id of elapsed.keys()) set(id, undefined);
    },
    subscribe: (id: string, notify: () => void) => {
      const subscribers = listeners.get(id) ?? new Set<() => void>();
      subscribers.add(notify);
      listeners.set(id, subscribers);
      return () => {
        subscribers.delete(notify);
        if (!subscribers.size) listeners.delete(id);
      };
    },
  };
}

export function useRegionElapsed(clock: ReturnType<typeof createRegionPlaybackClock>, id: string, locked: boolean, fallback = -1) {
  const subscribe = useCallback((notify: () => void) => clock.subscribe(id, notify), [clock, id]);
  const getElapsed = useCallback(() => locked ? clock.get(id) ?? fallback : -1, [clock, locked, id, fallback]);
  return useSyncExternalStore(subscribe, getElapsed);
}
