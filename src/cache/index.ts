export interface DatabaseCacheStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PendingDatabaseWrite {
  id: string;
  clientKey: string;
  method: "POST" | "PATCH" | "DELETE";
  path: string;
  body?: unknown;
  createdAt: number;
  /** Set when the server refused the write. It is kept until the app retries or discards it. */
  rejected?: { status: number; message: string };
}

interface DatabaseCacheState {
  snapshots: Record<string, unknown>;
  pending: PendingDatabaseWrite[];
}

const CACHE_KEY = "baclet:database-cache:v1";

/** Refused writes that nobody handles must not fill the storage. */
const MAX_REJECTED = 100;

const memoryValues = new Map<string, string>();

const memoryStorage: DatabaseCacheStorage = {
  getItem: (key) => memoryValues.get(key) ?? null,
  setItem: (key, value) => {
    memoryValues.set(key, value);
  },
  removeItem: (key) => {
    memoryValues.delete(key);
  },
};

const state: DatabaseCacheState = { snapshots: {}, pending: [] };
let persistenceStorage: DatabaseCacheStorage = memoryStorage;

function emptyState(): DatabaseCacheState {
  return { snapshots: {}, pending: [] };
}

function load(): void {
  try {
    const raw = persistenceStorage.getItem(CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<DatabaseCacheState>;
    state.snapshots = parsed.snapshots ?? {};
    const saved = Array.isArray(parsed.pending) ? parsed.pending : [];
    // Writes from before this call are only in memory.
    const known = new Set(saved.map((write) => write.id));
    state.pending = [...saved, ...state.pending.filter((write) => !known.has(write.id))];
  } catch {
    state.snapshots = {};
  }
}

function save(): void {
  try {
    persistenceStorage.setItem(CACHE_KEY, JSON.stringify(state));
  } catch {
    persistenceStorage = memoryStorage;
    persistenceStorage.setItem(CACHE_KEY, JSON.stringify(state));
  }
}

export function enableDatabasePersistence(
  storage?: DatabaseCacheStorage | null,
): () => void {
  if (storage === undefined && typeof localStorage !== "undefined") {
    persistenceStorage = localStorage;
  } else {
    persistenceStorage = storage ?? memoryStorage;
  }
  load();
  return () => {
    persistenceStorage.removeItem(CACHE_KEY);
    state.snapshots = {};
    state.pending = [];
  };
}

export function getCachedSnapshot<T>(key: string): T | undefined {
  return state.snapshots[key] as T | undefined;
}

export function setCachedSnapshot<T>(key: string, value: T): void {
  state.snapshots[key] = value;
  save();
}

export function enqueuePendingWrite(write: PendingDatabaseWrite): void {
  state.pending.push(write);
  save();
}

/** Writes that wait for a connection. */
export function listPendingWrites(clientKey?: string): PendingDatabaseWrite[] {
  return state.pending.filter((write) => !write.rejected && (!clientKey || write.clientKey === clientKey));
}

/** Writes that the server refused. */
export function listRejectedWrites(clientKey: string): PendingDatabaseWrite[] {
  return state.pending.filter((write) => write.rejected && write.clientKey === clientKey);
}

/** Replaces a write, in its place in the queue. */
export function replacePendingWrite(write: PendingDatabaseWrite): void {
  state.pending = state.pending.map((old) => (old.id === write.id ? write : old));
  const surplus = state.pending.filter((one) => one.rejected).slice(0, -MAX_REJECTED);
  if (surplus.length) state.pending = state.pending.filter((one) => !surplus.includes(one));
  save();
}

export function removePendingWrite(id: string): void {
  state.pending = state.pending.filter((write) => write.id !== id);
  save();
}

export function clearDatabaseCache(): void {
  state.snapshots = {};
  state.pending = [];
  persistenceStorage.removeItem(CACHE_KEY);
}
