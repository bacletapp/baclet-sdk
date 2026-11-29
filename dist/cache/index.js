const CACHE_KEY = "baclet:database-cache:v1";
const memoryValues = new Map();
const memoryStorage = {
    getItem: (key) => memoryValues.get(key) ?? null,
    setItem: (key, value) => {
        memoryValues.set(key, value);
    },
    removeItem: (key) => {
        memoryValues.delete(key);
    },
};
const state = { snapshots: {}, pending: [] };
let persistenceStorage = memoryStorage;
function emptyState() {
    return { snapshots: {}, pending: [] };
}
function load() {
    try {
        const raw = persistenceStorage.getItem(CACHE_KEY);
        if (!raw)
            return;
        const parsed = JSON.parse(raw);
        state.snapshots = parsed.snapshots ?? {};
        state.pending = Array.isArray(parsed.pending) ? parsed.pending : [];
    }
    catch {
        state.snapshots = {};
        state.pending = [];
    }
}
function save() {
    try {
        persistenceStorage.setItem(CACHE_KEY, JSON.stringify(state));
    }
    catch {
        persistenceStorage = memoryStorage;
        persistenceStorage.setItem(CACHE_KEY, JSON.stringify(state));
    }
}
export function enableDatabasePersistence(storage) {
    if (storage === undefined && typeof localStorage !== "undefined") {
        persistenceStorage = localStorage;
    }
    else {
        persistenceStorage = storage ?? memoryStorage;
    }
    load();
    return () => {
        persistenceStorage.removeItem(CACHE_KEY);
        state.snapshots = {};
        state.pending = [];
    };
}
export function getCachedSnapshot(key) {
    return state.snapshots[key];
}
export function setCachedSnapshot(key, value) {
    state.snapshots[key] = value;
    save();
}
export function enqueuePendingWrite(write) {
    state.pending.push(write);
    save();
}
export function listPendingWrites(clientKey) {
    return state.pending.filter((write) => !clientKey || write.clientKey === clientKey);
}
export function removePendingWrite(id) {
    state.pending = state.pending.filter((write) => write.id !== id);
    save();
}
export function clearDatabaseCache() {
    state.snapshots = {};
    state.pending = [];
    persistenceStorage.removeItem(CACHE_KEY);
}
