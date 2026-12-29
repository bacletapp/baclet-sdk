import { BacletError, getBaclet } from "../index.js";
import { subscribeSnapshot } from "../realtime/index.js";
import { enableDatabasePersistence as enableCachePersistence, enqueuePendingWrite, getCachedSnapshot, listPendingWrites, removePendingWrite, setCachedSnapshot, } from "../cache/index.js";
/** The most rows the API returns in one request. */
const PAGE_SIZE = 1000;
const clients = new Map();
const listeners = new Map();
const flushing = new Set();
export function getDatabase(client = getBaclet()) {
    if (typeof window !== "undefined")
        clients.set(client.dataScope, client);
    return { client };
}
export function ref(database, path) {
    return { database, path: path.replace(/^\/+|\/+$/g, "") };
}
/** Sorts by a field. Pass "desc" for the largest or newest rows first. */
export function orderByChild(field, direction = "asc") {
    return { kind: "orderByChild", field, value: direction };
}
export function equalTo(value) {
    return { kind: "equalTo", value };
}
export function startAfter(value) {
    return { kind: "startAfter", value };
}
/** Returns at most this many rows, from the start of the order. */
export function limitToFirst(limit) {
    return { kind: "limitToFirst", value: limit };
}
/**
 * The original name of `limitToFirst`, kept because existing apps use it. It does not reverse
 * the order. For the newest rows use `orderByChild("createdAt", "desc")` with `limitToFirst`.
 */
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
            if (constraint.value === "desc")
                params.desc = "true";
        }
        if (constraint.kind === "equalTo" && constraint.value !== undefined) {
            params.equalTo = String(constraint.value);
        }
        if (constraint.kind === "startAfter" && constraint.value !== undefined) {
            params.cursor = String(constraint.value);
        }
        if (constraint.kind === "limitToFirst" || constraint.kind === "limitToLast") {
            params.limit = String(constraint.value);
        }
    }
    return params;
}
function queryKey(database, reference, params = {}) {
    return `${database.client.dataScope}|${reference.path}|${JSON.stringify(params)}`;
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
    // randomUUID is missing on plain http pages and in React Native, but keys must still be UUIDs.
    return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (digit) => {
        const random = typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function"
            ? crypto.getRandomValues(new Uint8Array(1))[0]
            : Math.floor(Math.random() * 256);
        return (Number(digit) ^ (random & (15 >> (Number(digit) / 4)))).toString(16);
    });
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
            // Someone else may have signed in since. Their account must not send this write.
            if (!client || client.dataScope !== clientKey)
                break;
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
/** Sends writes that the client's current user queued while offline. */
export function flushDatabaseWrites(client = getBaclet()) {
    clients.set(client.dataScope, client);
    void flushPendingWrites(client.dataScope);
}
async function withOfflineWrite(database, reference, method, path, body, key, send) {
    const scope = database.client.dataScope;
    try {
        return await send();
    }
    catch (error) {
        // A server must know that a write failed, so only user clients queue it.
        if (!isNetworkError(error) || database.client.secretKey || database.client.dataScope !== scope)
            throw error;
        const pending = {
            id: createKey(),
            clientKey: scope,
            method,
            path,
            body,
            createdAt: Date.now(),
        };
        enqueuePendingWrite(pending);
        optimisticApply(database, reference, method, body, key);
        flushDatabaseWrites(database.client);
        return { key };
    }
}
export async function get(reference) {
    const { collection, key } = splitReference(reference);
    const params = isQuery(reference) ? queryParams(reference) : {};
    const queryString = new URLSearchParams({ path: collection, ...params }).toString();
    if (key) {
        try {
            const result = await reference.database.client.dataRequest(`${basePath(reference.database)}/rows/${encodeURIComponent(key)}?${queryString}`);
            return makeSnapshot(result.record, key);
        }
        catch (error) {
            if (isBacletStatus(error, 404))
                return makeSnapshot(null, key);
            throw error;
        }
    }
    // Without a limit the caller wants every row, so read them page by page.
    const records = [];
    for (;;) {
        const page = new URLSearchParams(queryString);
        if (!params.limit) {
            page.set("limit", String(PAGE_SIZE));
            page.set("offset", String(records.length));
        }
        const result = await reference.database.client.dataRequest(`${basePath(reference.database)}/rows?${page.toString()}`);
        records.push(...result.records);
        if (params.limit || result.records.length < PAGE_SIZE)
            return snapshotFromRecords(records);
    }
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
            if (current === null) {
                return await reference.database.client.dataRequest(`${basePath(reference.database)}/rows`, { method: "POST", body: { path: collection, key, value: next } });
            }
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
    const scope = database.client.dataScope;
    const key = queryKey(database, reference, params);
    const normalized = isQuery(reference)
        ? reference
        : query(reference);
    if (!listeners.has(key))
        listeners.set(key, new Set());
    listeners.get(key)?.add(callback);
    const { key: rowKey } = splitReference(reference);
    const cached = getCachedSnapshot(key);
    if (cached !== undefined)
        callback(makeSnapshot(cached, rowKey || null, true));
    const fetchSnapshot = async () => (await get(normalized)).val();
    const unsubscribe = subscribeSnapshot({
        apiUrl: database.client.apiUrl,
        projectID: database.client.projectID,
        publishableKey: database.client.publishableKey,
        path: reference.path,
        params,
        parse: (message) => {
            const records = message;
            if (rowKey)
                return records[0] ?? null;
            // The stream carries one page. A bigger table is read in full instead.
            if (!params.limit && records.length >= PAGE_SIZE)
                return fetchSnapshot();
            return snapshotFromRecords(records).val();
        },
        getToken: async () => {
            const session = await database.client.getSession();
            return session?.tokens.access_token ?? null;
        },
        fetchSnapshot,
        onSnapshot: (value) => {
            if (database.client.dataScope !== scope) {
                // The user changed, so these rows must not reach the previous user's cache or listeners.
                callback(makeSnapshot(value));
                return;
            }
            setCachedSnapshot(key, value);
            emit(key, value, false);
        },
        onError,
        pollOnly: Boolean(database.client.secretKey),
    });
    return () => {
        listeners.get(key)?.delete(callback);
        unsubscribe();
    };
}
if (typeof window !== "undefined") {
    window.addEventListener("online", () => {
        for (const client of new Set(clients.values()))
            flushDatabaseWrites(client);
    });
}
