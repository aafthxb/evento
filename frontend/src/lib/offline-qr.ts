/**
 * Offline QR ticket cache backed by IndexedDB partitioned by active auth scope.
 * Avoids mirroring PII to plain localStorage so tickets cannot leak across accounts.
 */
import type { StudentRegistration } from "@/lib/api";
import { getActiveAuthScope } from "@/lib/memoryCache";

const DB_NAME = "evento-offline-db";
const DB_VERSION = 2;
const STORE_NAME = "tickets_by_scope";
const LEGACY_STORE_NAME = "tickets";
const LEGACY_LOCAL_STORAGE_KEY = "evento_offline_tickets_v1";
const LEGACY_SYNCED_AT_KEY = "evento_offline_tickets_synced_at";
const SYNCED_AT_PREFIX = "evento_offline_tickets_synced_at::";

interface ScopedTicketRecord {
  scope: string;
  tickets: StudentRegistration[];
  syncedAt: string;
}

function purgeLegacyStorage(): void {
  try {
    window.localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_SYNCED_AT_KEY);
  } catch {
    // ignore storage errors
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (db.objectStoreNames.contains(LEGACY_STORE_NAME)) {
        db.deleteObjectStore(LEGACY_STORE_NAME);
      }
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "scope" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Failed to open IndexedDB"));
  });
}

function currentUserScope(): string | null {
  const scope = getActiveAuthScope();
  if (!scope || scope === "anon") return null;
  return scope;
}

export async function saveOfflineTickets(tickets: StudentRegistration[]): Promise<void> {
  if (typeof window === "undefined") return;
  purgeLegacyStorage();
  const scope = currentUserScope();
  if (!scope) return;

  const syncedAt = new Date().toISOString();
  try {
    window.localStorage.setItem(`${SYNCED_AT_PREFIX}${scope}`, syncedAt);
  } catch {
    // ignore storage errors
  }

  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const record: ScopedTicketRecord = { scope, tickets, syncedAt };
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB write failed"));
    });
    db.close();
  } catch {
    // IndexedDB unavailable; do not fall back to plain localStorage for PII
  }
}

export async function loadOfflineTickets(): Promise<StudentRegistration[]> {
  if (typeof window === "undefined") return [];
  purgeLegacyStorage();
  const scope = currentUserScope();
  if (!scope) return [];

  try {
    const db = await openDb();
    const record = await new Promise<ScopedTicketRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(scope);
      req.onsuccess = () => resolve(req.result as ScopedTicketRecord | undefined);
      req.onerror = () => reject(req.error || new Error("IndexedDB read failed"));
    });
    db.close();
    if (record && record.scope === scope && Array.isArray(record.tickets)) {
      return record.tickets;
    }
  } catch {
    // ignore IndexedDB errors
  }
  return [];
}

export function getOfflineLastSyncedAt(): string | null {
  if (typeof window === "undefined") return null;
  const scope = currentUserScope();
  if (!scope) return null;
  try {
    return window.localStorage.getItem(`${SYNCED_AT_PREFIX}${scope}`);
  } catch {
    return null;
  }
}

export async function clearOfflineTickets(): Promise<void> {
  if (typeof window === "undefined") return;
  purgeLegacyStorage();
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(SYNCED_AT_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore
  }
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}
