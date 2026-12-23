/**
 * Offline QR ticket cache backed by IndexedDB with automatic localStorage fallback.
 * Ensures confirmed passes stay readable at campus gates with spotty/no connectivity.
 */
import type { StudentRegistration } from "@/lib/api";

const DB_NAME = "evento-offline-db";
const DB_VERSION = 1;
const STORE_NAME = "tickets";
const LOCAL_STORAGE_KEY = "evento_offline_tickets_v1";
const SYNCED_AT_KEY = "evento_offline_tickets_synced_at";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Failed to open IndexedDB"));
  });
}

function saveToLocalStorage(tickets: StudentRegistration[], syncedAt: string): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(tickets));
    window.localStorage.setItem(SYNCED_AT_KEY, syncedAt);
  } catch {
    // ignore storage quota errors
  }
}

function loadFromLocalStorage(): StudentRegistration[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StudentRegistration[]) : [];
  } catch {
    return [];
  }
}

export async function saveOfflineTickets(tickets: StudentRegistration[]): Promise<void> {
  if (typeof window === "undefined") return;
  const syncedAt = new Date().toISOString();
  saveToLocalStorage(tickets, syncedAt);

  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      for (const ticket of tickets) {
        store.put(ticket);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB write failed"));
    });
    db.close();
  } catch {
    // localStorage mirror already saved
  }
}

export async function loadOfflineTickets(): Promise<StudentRegistration[]> {
  if (typeof window === "undefined") return [];
  try {
    const db = await openDb();
    const rows = await new Promise<StudentRegistration[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result || []) as StudentRegistration[]);
      req.onerror = () => reject(req.error || new Error("IndexedDB read failed"));
    });
    db.close();
    if (rows.length > 0) return rows;
  } catch {
    // fall through to localStorage
  }
  return loadFromLocalStorage();
}

export function getOfflineLastSyncedAt(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(SYNCED_AT_KEY);
  } catch {
    return null;
  }
}

export async function clearOfflineTickets(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(LOCAL_STORAGE_KEY);
    window.localStorage.removeItem(SYNCED_AT_KEY);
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
