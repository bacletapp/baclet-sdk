const CACHE_KEY = "baclet:database-cache:v1";
/** Refused writes that nobody handles must not fill the storage. */
const MAX_REJECTED = 100;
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
        const saved = Array.isArray(parsed.pending) ? parsed.pending : [];
        // Writes from before this call are only in memory.
        const known = new Set(saved.map((write) => write.id));
        state.pending = [...saved, ...state.pending.filter((write) => !known.has(write.id))];
    }
    catch {
        state.snapshots = {};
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
/** Writes that wait for a connection. */
export function listPendingWrites(clientKey) {
    return state.pending.filter((write) => !write.rejected && (!clientKey || write.clientKey === clientKey));
}
/** Writes that the server refused. */
export function listRejectedWrites(clientKey) {
    return state.pending.filter((write) => write.rejected && write.clientKey === clientKey);
}
/** Replaces a write, in its place in the queue. */
export function replacePendingWrite(write) {
    state.pending = state.pending.map((old) => (old.id === write.id ? write : old));
    const surplus = state.pending.filter((one) => one.rejected).slice(0, -MAX_REJECTED);
    if (surplus.length)
        state.pending = state.pending.filter((one) => !surplus.includes(one));
    save();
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
