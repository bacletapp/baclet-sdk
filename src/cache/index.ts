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
}

interface DatabaseCacheState {
  snapshots: Record<string, unknown>;
  pending: PendingDatabaseWrite[];
}

const CACHE_KEY = "baclet:database-cache:v1";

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
    state.pending = Array.isArray(parsed.pending) ? parsed.pending : [];
  } catch {
    state.snapshots = {};
    state.pending = [];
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

export function listPendingWrites(clientKey?: string): PendingDatabaseWrite[] {
  return state.pending.filter((write) => !clientKey || write.clientKey === clientKey);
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
