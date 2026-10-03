/**
 * Reactive offline cache (architecture.md: "MMKV — cache réactif offline des états
 * locaux").
 *
 * MMKV is a native module, so it is absent in Expo Go and on web. Wrapped behind the
 * same abstraction pattern as secure storage: the app degrades to an in-memory map,
 * losing offline persistence but never crashing. Nothing financial is decided from
 * this cache — it holds the last-known profile, recent contacts and transfer list so
 * the conversational screen can paint before the network answers.
 */
import { MMKV } from 'react-native-mmkv';

export const CACHE_KEY = {
  PROFILE: 'cache.profile',
  BENEFICIARIES: 'cache.beneficiaries',
  TRANSFERS: 'cache.transfers',
  CORRIDOR_LIMITS: 'cache.corridorLimits',
} as const;
export type CacheKey = (typeof CACHE_KEY)[keyof typeof CACHE_KEY];

interface KeyValueStore {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  delete(key: string): void;
  clearAll(): void;
}

function createStore(): KeyValueStore {
  try {
    return new MMKV({ id: 'corridor.cache' });
  } catch {
    const map = new Map<string, string>();
    return {
      getString: (key) => map.get(key),
      set: (key, value) => void map.set(key, value),
      delete: (key) => void map.delete(key),
      clearAll: () => map.clear(),
    };
  }
}

const store = createStore();

/**
 * Reads a cached value, validated by the caller's schema parser.
 *
 * The parser is mandatory, not optional: a cache entry written by a previous build of
 * the app is an external input by the time this build reads it, and
 * code-standards.md requires every external input to be validated at the boundary.
 * An entry that no longer parses is dropped rather than repaired.
 */
export function readCache<T>(key: CacheKey, parse: (value: unknown) => T): T | null {
  const raw = store.getString(key);
  if (raw === undefined) return null;
  try {
    return parse(JSON.parse(raw));
  } catch {
    store.delete(key);
    return null;
  }
}

export function writeCache(key: CacheKey, value: unknown): void {
  try {
    store.set(key, JSON.stringify(value));
  } catch {
    // A cache write must never break a render. Losing the entry is the safe outcome.
  }
}

export function clearCache(): void {
  store.clearAll();
}
