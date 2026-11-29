import { BacletError, getBaclet } from "../index.js";
import { subscribeSnapshot } from "../realtime/index.js";
import { enableDatabasePersistence as enableCachePersistence, enqueuePendingWrite, getCachedSnapshot, listPendingWrites, removePendingWrite, setCachedSnapshot, } from "../cache/index.js";
const clients = new Map();
const listeners = new Map();
const flushing = new Set();
export function getDatabase(client = getBaclet()) {
    clients.set(client.publishableKey, client);
    return { client };
}
export function ref(database, path) {
    return { database, path: path.replace(/^\/+|\/+$/g, "") };
}
export function orderByChild(field) {
    return { kind: "orderByChild", field };
}
export function equalTo(value) {
    return { kind: "equalTo", value };
}
export function startAfter(value) {
    return { kind: "startAfter", value };
}
export function limitToLast(limit) {
    return { kind: "limitToLast", value: limit };
}
export function query(reference, ...constraints) {
    return { ...reference, constraints };
}
export function serverTimestamp() {
    return { ".sv": "timestamp" };
}
export function enableDatabasePersistence(storage) {
    return enableCachePersistence(storage);
}
function isQuery(reference) {
    return Array.isArray(reference.constraints);
}
function splitReference(reference) {
    const parts = reference.path.split("/").filter(Boolean);
    return { collection: parts[0] ?? "", key: parts.slice(1).join("/") };
}
function basePath(database) {
    return `/v1/projects/${database.client.projectID}/database`;
}
function queryParams(reference) {
    const params = {};
    for (const constraint of reference.constraints) {
        if (constraint.kind === "orderByChild" && constraint.field) {
            params.orderBy = constraint.field;
        }
        if (constraint.kind === "equalTo" && constraint.value !== undefined) {
            params.equalTo = String(constraint.value);
        }
        if (constraint.kind === "startAfter" && constraint.value !== undefined) {
            params.cursor = String(constraint.value);
        }
        if (constraint.kind === "limitToLast" && constraint.value !== undefined) {
            params.limit = String(constraint.value);
        }
    }
    return params;
}
function queryKey(database, reference, params = {}) {
    return `${database.client.publishableKey}|${reference.path}|${JSON.stringify(params)}`;
}
function makeSnapshot(value, key = null, fromCache = false) {
    return {
        key: () => key,
        val: () => value,
        exists: () => value !== null && value !== undefined,
        fromCache,
    };
}
function snapshotFromRecords(records, fromCache = false) {
    const value = {};
    for (const record of records) {
        const key = String(record.key ?? "");
        if (key)
            value[key] = record;
    }
    return makeSnapshot(value, null, fromCache);
}
function isBacletStatus(error, status) {
    return error instanceof BacletError && error.status === status;
}
function isNetworkError(error) {
    return !(error instanceof BacletError) || error.status === 0;
}
function createKey() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
function emit(key, value, fromCache) {
    const listenersForKey = listeners.get(key);
    if (!listenersForKey)
        return;
    const snapshot = makeSnapshot(value, null, fromCache);
    for (const listener of listenersForKey)
        listener(snapshot);
}
function optimisticApply(database, reference, method, value, key) {
    const { collection } = splitReference(reference);
    const baseKey = queryKey(database, ref(database, collection));
    const cached = getCachedSnapshot(baseKey);
    if (!cached)
        return;
    const next = { ...cached };
    if (method === "DELETE") {
        delete next[key];
    }
    else if (method === "POST" || method === "PATCH") {
        next[key] = {
            ...(typeof value === "object" && value !== null ? value : {}),
            key,
        };
    }
    setCachedSnapshot(baseKey, next);
    emit(baseKey, next, true);
}
async function flushPendingWrites(clientKey) {
    if (flushing.has(clientKey))
        return;
    flushing.add(clientKey);
    try {
        for (const pending of listPendingWrites(clientKey)) {
            const client = clients.get(clientKey);
            if (!client)
                continue;
            try {
                await client.dataRequest(pending.path, {
                    method: pending.method,
                    body: pending.body,
                });
                removePendingWrite(pending.id);
            }
            catch (error) {
                if (isNetworkError(error))
                    break;
                removePendingWrite(pending.id);
            }
        }
    }
    finally {
        flushing.delete(clientKey);
    }
}
async function withOfflineWrite(database, reference, method, path, body, key, send) {
    try {
        return await send();
    }
    catch (error) {
        if (!isNetworkError(error))
            throw error;
        const pending = {
            id: createKey(),
            clientKey: database.client.publishableKey,
            method,
            path,
            body,
            createdAt: Date.now(),
        };
        enqueuePendingWrite(pending);
        optimisticApply(database, reference, method, body, key);
        void flushPendingWrites(database.client.publishableKey);
        return { key };
    }
}
export async function get(reference) {
    const { collection, key } = splitReference(reference);
    const params = isQuery(reference) ? queryParams(reference) : {};
    const queryString = new URLSearchParams({ path: collection, ...params }).toString();
    if (key) {
        const result = await reference.database.client.dataRequest(`${basePath(reference.database)}/rows/${encodeURIComponent(key)}?${queryString}`);
        return makeSnapshot(result.record, key);
    }
    const result = await reference.database.client.dataRequest(`${basePath(reference.database)}/rows?${queryString}`);
    return snapshotFromRecords(result.records);
}
export async function set(reference, value) {
    const { collection, key } = splitReference(reference);
    if (!key)
        return push(reference, value);
    const body = { path: collection, key, value };
    const path = `${basePath(reference.database)}/rows/${encodeURIComponent(key)}`;
    return withOfflineWrite(reference.database, reference, "PATCH", path, body, key, async () => {
        try {
            return await reference.database.client.dataRequest(path, {
                method: "PATCH",
                body,
            });
        }
        catch (error) {
            if (!isBacletStatus(error, 404))
                throw error;
            return reference.database.client.dataRequest(`${basePath(reference.database)}/rows`, { method: "POST", body });
        }
    });
}
export async function push(reference, value) {
    const key = createKey();
    return set(ref(reference.database, `${reference.path}/${key}`), value);
}
export async function update(reference, value) {
    const { collection, key } = splitReference(reference);
    if (!key)
        throw new BacletError("update() requires a keyed reference.", 400);
    const body = { path: collection, value };
    const path = `${basePath(reference.database)}/rows/${encodeURIComponent(key)}`;
    return withOfflineWrite(reference.database, reference, "PATCH", path, body, key, () => reference.database.client.dataRequest(path, {
        method: "PATCH",
        body,
    }));
}
export async function remove(reference) {
    const { collection, key } = splitReference(reference);
    if (!key)
        throw new BacletError("remove() requires a keyed reference.", 400);
    const body = { path: collection };
    const path = `${basePath(reference.database)}/rows/${encodeURIComponent(key)}`;
    await withOfflineWrite(reference.database, reference, "DELETE", path, body, key, async () => {
        await reference.database.client.dataRequest(path, {
            method: "DELETE",
            body,
        });
        return { key };
    });
}
export async function runTransaction(reference, updater) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const snapshot = await get(reference);
        const current = snapshot.val();
        const version = typeof current === "object" && current !== null
            ? current._version
            : undefined;
        const next = updater(current);
        const { collection, key } = splitReference(reference);
        if (!key)
            throw new BacletError("runTransaction() requires a keyed reference.", 400);
        const body = { path: collection, key, value: next, ifVersion: version };
        try {
            return await reference.database.client.dataRequest(`${basePath(reference.database)}/transactions`, { method: "POST", body });
        }
        catch (error) {
            if (isBacletStatus(error, 409))
                continue;
            throw error;
        }
    }
    throw new BacletError("Transaction failed after too many conflicts.", 409);
}
export function onValue(reference, callback, onError) {
    const database = reference.database;
    const params = isQuery(reference) ? queryParams(reference) : {};
    const key = queryKey(database, reference, params);
    const normalized = isQuery(reference)
        ? reference
        : query(reference);
    if (!listeners.has(key))
        listeners.set(key, new Set());
    listeners.get(key)?.add(callback);
    const cached = getCachedSnapshot(key);
    if (cached !== undefined)
        callback(makeSnapshot(cached, null, true));
    const unsubscribe = subscribeSnapshot({
        apiUrl: database.client.apiUrl,
        projectID: database.client.projectID,
        publishableKey: database.client.publishableKey,
        path: splitReference(reference).collection,
        params,
        getToken: async () => {
            const session = await database.client.getSession();
            return session?.tokens.access_token ?? null;
        },
        fetchSnapshot: async () => {
            const snapshot = await get(normalized);
            return snapshot.val();
        },
        onSnapshot: (value) => {
            setCachedSnapshot(key, value);
            emit(key, value, false);
        },
        onError,
    });
    return () => {
        listeners.get(key)?.delete(callback);
        unsubscribe();
    };
}
if (typeof window !== "undefined") {
    window.addEventListener("online", () => {
        for (const clientKey of clients.keys())
            void flushPendingWrites(clientKey);
    });
}
