/**
 * Session-scoped, logout-cleared in-memory SWR cache for read-only list fetches.
 *
 * Strictly memory-only (never persisted to localStorage or sessionStorage).
 * Keys are partitioned by an opaque, non-secret auth scope ("anon" or a short
 * FNV-1a hash of the active JWT user claim) and wiped immediately on sign-out
 * or session token changes.
 */

export const ACCESS_TOKEN_KEY = "evento_access_token";
export const AUTH_CLEARED_EVENT = "evento:auth-cleared";

export const DEFAULT_FRESH_MS = 30_000;
export const DEFAULT_MAX_STALE_MS = 30 * 60_000;
const MAX_CACHE_ENTRIES = 200;

interface CacheEntry<T> {
  data: T;
  updatedAt: number;
}

export interface MemoryCacheReadOptions {
  freshMs?: number;
  maxStaleMs?: number;
}

export interface SwrFetchOptions<T> {
  freshMs?: number;
  maxStaleMs?: number;
  force?: boolean;
  onRevalidated?: (data: T) => void;
}

const cache = new Map<string, CacheEntry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();
let listenersAttached = false;

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function decodeJwtPayloadSegment(segment: string): Record<string, unknown> | null {
  try {
    const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), "=");
    const decoded = atob(padded);
    const parsed = JSON.parse(decoded);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function getActiveAuthScope(): string | null {
  if (typeof window === "undefined") return null;
  const token = window.localStorage.getItem(ACCESS_TOKEN_KEY);
  if (!token) return "anon";

  const parts = token.split(".");
  if (parts.length >= 2 && parts[1]) {
    const payload = decodeJwtPayloadSegment(parts[1]);
    const identifier = payload?.user_id ?? payload?.sub ?? parts[1];
    return `u:${fnv1aHex(String(identifier))}`;
  }
  return `u:${fnv1aHex(token)}`;
}

function makeScopedKey(scope: string, key: string): string {
  return `${scope}::${key}`;
}

export function clearMemoryCache(): void {
  cache.clear();
  inFlight.clear();
}

export function invalidateMemoryCache(keyPrefix?: string): void {
  if (!keyPrefix) {
    clearMemoryCache();
    return;
  }

  for (const scopedKey of Array.from(cache.keys())) {
    const sepIndex = scopedKey.indexOf("::");
    const logicalKey = sepIndex >= 0 ? scopedKey.slice(sepIndex + 2) : scopedKey;
    if (logicalKey === keyPrefix || logicalKey.startsWith(keyPrefix)) {
      cache.delete(scopedKey);
    }
  }

  for (const scopedKey of Array.from(inFlight.keys())) {
    const sepIndex = scopedKey.indexOf("::");
    const logicalKey = sepIndex >= 0 ? scopedKey.slice(sepIndex + 2) : scopedKey;
    if (logicalKey === keyPrefix || logicalKey.startsWith(keyPrefix)) {
      inFlight.delete(scopedKey);
    }
  }
}

function setCacheEntry(scopedKey: string, data: unknown): void {
  if (cache.has(scopedKey)) {
    cache.delete(scopedKey);
  } else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(scopedKey, { data, updatedAt: Date.now() });
}

export function readMemoryCache<T>(
  key: string,
  options: MemoryCacheReadOptions = {}
): { data: T; isFresh: boolean; updatedAt: number } | null {
  const scope = getActiveAuthScope();
  if (!scope) return null;

  const freshMs = options.freshMs ?? DEFAULT_FRESH_MS;
  const maxStaleMs = options.maxStaleMs ?? DEFAULT_MAX_STALE_MS;
  const scopedKey = makeScopedKey(scope, key);
  const entry = cache.get(scopedKey) as CacheEntry<T> | undefined;
  if (!entry) return null;

  const age = Date.now() - entry.updatedAt;
  if (age > maxStaleMs) {
    cache.delete(scopedKey);
    return null;
  }

  // Refresh LRU order on read
  cache.delete(scopedKey);
  cache.set(scopedKey, entry);

  return {
    data: entry.data,
    isFresh: age < freshMs,
    updatedAt: entry.updatedAt,
  };
}

export function writeMemoryCache<T>(key: string, data: T): void {
  const scope = getActiveAuthScope();
  if (!scope) return;
  setCacheEntry(makeScopedKey(scope, key), data);
}

export function swrFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: SwrFetchOptions<T> = {}
): Promise<T> {
  const scopeAtStart = getActiveAuthScope();
  if (!scopeAtStart) {
    return fetcher();
  }

  const { freshMs = DEFAULT_FRESH_MS, maxStaleMs = DEFAULT_MAX_STALE_MS, force = false, onRevalidated } =
    options;

  if (!force) {
    const cached = readMemoryCache<T>(key, { freshMs, maxStaleMs });
    if (cached?.isFresh) {
      return Promise.resolve(cached.data);
    }
  }

  const scopedKey = makeScopedKey(scopeAtStart, key);
  if (!force) {
    const existing = inFlight.get(scopedKey) as Promise<T> | undefined;
    if (existing) {
      return existing;
    }
  }

  const promise = fetcher()
    .then((data) => {
      if (getActiveAuthScope() === scopeAtStart && inFlight.get(scopedKey) === promise) {
        setCacheEntry(scopedKey, data);
        onRevalidated?.(data);
      }
      return data;
    })
    .finally(() => {
      if (inFlight.get(scopedKey) === promise) {
        inFlight.delete(scopedKey);
      }
    });

  inFlight.set(scopedKey, promise);
  return promise;
}

function attachListeners(): void {
  if (listenersAttached || typeof window === "undefined") return;
  listenersAttached = true;

  window.addEventListener(AUTH_CLEARED_EVENT, clearMemoryCache);
  window.addEventListener("storage", (event) => {
    if (event.key === ACCESS_TOKEN_KEY && event.newValue !== event.oldValue) {
      clearMemoryCache();
    }
  });
}

attachListeners();
