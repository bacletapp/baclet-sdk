import { BacletError, getBaclet } from "../index.js";
import { encodeQuery } from "../platform.js";
import { follow } from "../realtime/live.js";
import { enableDatabasePersistence as enableCachePersistence, enqueuePendingWrite, getCachedSnapshot, listPendingWrites, listRejectedWrites, removePendingWrite, replacePendingWrite, setCachedSnapshot, } from "../cache/index.js";
import { changeRow, changeRows, targetOf } from "./overlay.js";
/** The most rows the API returns in one request. */
const PAGE_SIZE = 1000;
const clients = new Map();
const listeners = new Map();
const flushing = new Map();
/** Users whose writes were asked for again while they were being sent. */
const askedAgain = new Set();
const FIRST_RESEND_MS = 5_000;
const LAST_RESEND_MS = 60_000;
const resends = new Map();
/** What each group of listeners looks at, so waiting writes can be shown in it. */
const watched = new Map();
const rejectionListeners = new Set();
export function getDatabase(client = getBaclet()) {
    if (typeof window !== "undefined")
        clients.set(client.dataScope, client);
    return { client };
}
export function ref(database, path) {
    return { database, path: path.replace(/^\/+|\/+$/g, "") };
}
/**
 * Keeps rows whose field matches. Use several to narrow further, and add `orderByChild` to sort
 * by any field: `where("chatId", "==", id), orderByChild("createdAt", "desc")`.
 */
export function where(field, op, value) {
    return { kind: "where", field, op, value };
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
/**
 * Adds to a number that is in the database, so that two people who do it at once both count. Takes away
 * with a negative number. With `min`, nothing happens if the result would be lower, and the error has
 * status 412. Use text, such as `"0.1"`, for amounts that JavaScript cannot hold exactly.
 */
export function increment(by, options = {}) {
    return { ".sv": { increment: by, ...(options.min === undefined ? {} : { min: options.min }) } };
}
function hasIncrement(value) {
    return typeof value === "object" && value !== null && Object.values(value).some((field) => {
        const marker = field?.[".sv"];
        return typeof marker === "object" && marker !== null;
    });
}
export function enableDatabasePersistence(storage) {
    const forget = enableCachePersistence(storage);
    // Changes from before the app was closed go out without waiting for something else to happen.
    for (const client of new Set(clients.values()))
        flushIfPending(client);
    return forget;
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
    const conditions = [];
    for (const constraint of reference.constraints) {
        if (constraint.kind === "where") {
            // A missing value must not silently widen the query.
            if (constraint.value === undefined) {
                throw new BacletError(`where("${constraint.field}") was given undefined.`, 400);
            }
            conditions.push([constraint.field, constraint.op, constraint.value]);
        }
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
    if (conditions.length)
        params.where = JSON.stringify(conditions);
    return params;
}
function queryKey(database, reference, params = {}) {
    return `${database.client.dataScope}|${reference.path}|${JSON.stringify(params)}`;
}
// Objects sort keys that look like numbers, so the order of a query's rows is kept beside them.
const rowOrder = new WeakMap();
function rowsOf(value, key) {
    if (typeof value !== "object" || value === null)
        return [];
    if (key)
        return [value];
    // A copy, because apps often reverse or sort the list in place.
    return [...(rowOrder.get(value) ?? Object.values(value))];
}
function makeSnapshot(value, key = null, fromCache = false, hasPendingWrites = false) {
    return {
        key: () => key,
        val: () => value,
        exists: () => value !== null && value !== undefined,
        list: () => rowsOf(value, key),
        fromCache,
        hasPendingWrites,
    };
}
function snapshotFromRecords(records, fromCache = false) {
    const value = {};
    for (const record of records) {
        const key = String(record.key ?? "");
        if (key)
            value[key] = record;
    }
    rowOrder.set(value, records);
    return makeSnapshot(value, null, fromCache);
}
function isBacletStatus(error, status) {
    return error instanceof BacletError && error.status === status;
}
function isNetworkError(error) {
    return !(error instanceof BacletError) || error.status === 0;
}
function createKey(client) {
    const random = client.platform?.getRandomValues;
    if (!random && typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    // randomUUID is missing on plain http pages and in React Native, but keys must still be UUIDs.
    return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (digit) => {
        const byte = random
            ? random(new Uint8Array(1))[0]
            : typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function"
                ? crypto.getRandomValues(new Uint8Array(1))[0]
                : Math.floor(Math.random() * 256);
        return (Number(digit) ^ (byte & (15 >> (Number(digit) / 4)))).toString(16);
    });
}
const userOf = (scope) => scope.split("#")[1] ?? null;
function writesFor(scope, table, rowKey) {
    return listPendingWrites(scope).filter((write) => {
        const target = targetOf(write);
        return target.table === table && (!rowKey || target.key === rowKey);
    });
}
/** Puts writes into rows that came from the server. */
function withWrites(value, key, writes) {
    const view = watched.get(key);
    if (!view || !writes.length)
        return value;
    if (view.rowKey)
        return changeRow(value ?? null, writes, userOf(view.scope));
    return snapshotFromRecords(changeRows(rowsOf(value, null), writes, view.params, userOf(view.scope))).val();
}
function shownSnapshot(value, key, fromCache) {
    const view = watched.get(key);
    const writes = view ? writesFor(view.scope, view.table, view.rowKey) : [];
    return makeSnapshot(withWrites(value, key, writes), view?.rowKey ?? null, fromCache, writes.length > 0);
}
function emit(key, value, fromCache) {
    const listenersForKey = listeners.get(key);
    if (!listenersForKey?.size)
        return;
    const snapshot = shownSnapshot(value, key, fromCache);
    for (const listener of listenersForKey)
        listener(snapshot);
}
/** Shows a table again after its waiting writes changed. */
function showAgain(scope, table) {
    for (const [key, view] of watched) {
        if (view.scope !== scope || view.table !== table)
            continue;
        const saved = getCachedSnapshot(key);
        if (saved !== undefined)
            emit(key, saved, true);
    }
}
/** The server has the write now, so it becomes part of the rows until the next ones arrive. */
function confirm(write) {
    const { table, key: row } = targetOf(write);
    for (const [key, view] of watched) {
        if (view.scope !== write.clientKey || view.table !== table || (view.rowKey && view.rowKey !== row))
            continue;
        const saved = getCachedSnapshot(key);
        if (saved !== undefined)
            setCachedSnapshot(key, withWrites(saved, key, [write]));
    }
    removePendingWrite(write.id);
}
async function sendPendingWrite(client, pending) {
    const { table, key } = targetOf(pending);
    const create = async () => {
        const rows = `/v1/projects/${client.projectID}/database/rows`;
        try {
            return (await client.dataRequest(rows, { method: "POST", body: pending.body }))?.key ?? key;
        }
        catch (error) {
            if (!isBacletStatus(error, 409))
                throw error;
            // It may have arrived the first time, with only the answer lost on the way.
            await client.dataRequest(`${rows}/${encodeURIComponent(key)}?${encodeQuery({ path: table })}`).catch((missing) => {
                throw isBacletStatus(missing, 404) ? error : missing;
            });
            return key;
        }
    };
    if (pending.method === "POST")
        return create();
    try {
        await client.dataRequest(pending.path, { method: pending.method, body: pending.body });
    }
    catch (error) {
        if (!isBacletStatus(error, 404))
            throw error;
        // The row is gone already, which is what remove() asked for.
        if (pending.method === "DELETE")
            return key;
        // set() creates the row when it does not exist. Its body has the key, update()'s does not.
        if (!pending.body?.key)
            throw error;
        return create();
    }
    return key;
}
/** Trouble that passes by itself. Anything else is the server's answer. */
function isPassing(error) {
    if (isNetworkError(error))
        return true;
    const { status } = error;
    return status === 401 || status === 408 || status === 429 || status >= 500;
}
function resendLater(clientKey) {
    const resend = resends.get(clientKey) ?? { timer: null, wait: FIRST_RESEND_MS };
    resends.set(clientKey, resend);
    if (resend.timer)
        return;
    resend.timer = setTimeout(() => {
        resend.timer = null;
        resend.wait = Math.min(resend.wait * 2, LAST_RESEND_MS);
        void flushPendingWrites(clientKey);
    }, resend.wait);
    // Waiting must not keep a script from ending.
    resend.timer.unref?.();
}
function reject(client, write, error) {
    const { table, key } = targetOf(write);
    const creates = Boolean(write.body?.key);
    // Later changes to a row that was never created cannot work either.
    const lost = creates ? writesFor(write.clientKey, table, key).filter((one) => one.createdAt >= write.createdAt) : [write];
    for (const one of lost) {
        const refused = { ...one, rejected: { status: error.status, message: error.message } };
        replacePendingWrite(refused);
        let heard = false;
        for (const listener of rejectionListeners) {
            if (listener.client.dataScope !== write.clientKey)
                continue;
            heard = true;
            listener.callback(describeRejected(client, refused));
        }
        if (!heard)
            console.warn(`Baclet refused a change to ${table}/${key} that was made offline: ${error.message} Use onWriteRejected() to handle this.`);
    }
    showAgain(write.clientKey, table);
}
function describeRejected(client, write) {
    const { table, key } = targetOf(write);
    const body = write.body;
    return {
        id: write.id,
        type: write.method === "POST" ? "push" : write.method === "DELETE" ? "remove" : body?.key ? "set" : "update",
        path: `${table}/${key}`,
        ...(write.method === "DELETE" ? {} : { value: body?.value }),
        error: new BacletError(write.rejected?.message ?? "", write.rejected?.status ?? 0),
        createdAt: new Date(write.createdAt),
        retry: (value) => {
            if (!listRejectedWrites(write.clientKey).some((one) => one.id === write.id))
                return;
            const { rejected: _, ...again } = write;
            replacePendingWrite(value === undefined ? again : { ...again, body: { ...body, value } });
            showAgain(write.clientKey, table);
            void flushPendingWrites(write.clientKey);
        },
        discard: () => {
            if (listRejectedWrites(write.clientKey).some((one) => one.id === write.id))
                removePendingWrite(write.id);
        },
    };
}
/**
 * Calls back when the server refuses a change that was made offline, for example because the
 * person lost access meanwhile. The change is no longer shown, but it is kept until the app calls
 * `retry()` or `discard()`. Refusals from before this call are delivered too.
 */
export function onWriteRejected(database, callback) {
    const { client } = database;
    const listener = { client, callback };
    rejectionListeners.add(listener);
    const earlier = listRejectedWrites(client.dataScope);
    void Promise.resolve().then(() => {
        if (!rejectionListeners.has(listener))
            return;
        for (const write of earlier)
            callback(describeRejected(client, write));
    });
    return () => {
        rejectionListeners.delete(listener);
    };
}
/** How many of the signed-in person's changes still wait for a connection. Ask before signing out. */
export function countPendingWrites(database) {
    return listPendingWrites(database.client.dataScope).length;
}
function flushPendingWrites(clientKey) {
    const running = flushing.get(clientKey);
    if (running) {
        askedAgain.add(clientKey);
        return running;
    }
    askedAgain.delete(clientKey);
    const work = sendWaiting(clientKey).finally(() => flushing.delete(clientKey));
    flushing.set(clientKey, work);
    return work;
}
async function sendWaiting(clientKey) {
    for (;;) {
        const pending = listPendingWrites(clientKey)[0];
        const client = clients.get(clientKey);
        // Someone else may have signed in since. Their account must not send this write.
        if (!pending || !client || client.dataScope !== clientKey)
            return;
        try {
            const key = await sendPendingWrite(client, pending);
            confirm(pending);
            resends.delete(clientKey);
            followNewKey(pending, key);
        }
        catch (error) {
            if (client.dataScope !== clientKey)
                return;
            if (isPassing(error)) {
                // The connection may have come back while this attempt was failing.
                if (askedAgain.delete(clientKey))
                    continue;
                return resendLater(clientKey);
            }
            reject(client, pending, error);
        }
    }
}
/** A table that counts its keys up gives the row another key than the app chose. */
function followNewKey(created, key) {
    const { table, key: old } = targetOf(created);
    if (key === old)
        return;
    for (const write of writesFor(created.clientKey, table, old)) {
        const body = write.body;
        replacePendingWrite({ ...write, path: write.path.replace(/[^/]*$/, encodeURIComponent(key)), body: { ...body, ...(body.key ? { key } : {}) } });
    }
}
/** Sends writes that the client's current user queued while offline. */
export function flushDatabaseWrites(client = getBaclet()) {
    clients.set(client.dataScope, client);
    void flushPendingWrites(client.dataScope);
}
/** The server just answered, so writes queued while offline can go out. Not every platform reports being online. */
function flushIfPending(client) {
    if (listPendingWrites(client.dataScope).length)
        flushDatabaseWrites(client);
}
async function withOfflineWrite(database, reference, method, path, body, key, send) {
    const { client } = database;
    const scope = client.dataScope;
    const { collection } = splitReference(reference);
    const wait = () => {
        clients.set(scope, client);
        enqueuePendingWrite({ id: createKey(client), clientKey: scope, method, path, body, createdAt: Date.now() });
        showAgain(scope, collection);
        return { key };
    };
    // Changes to one row go out in the order they were made, or an older one would win.
    if (!client.secretKey && writesFor(scope, collection, key).length) {
        clients.set(scope, client);
        await flushPendingWrites(scope);
        if (client.dataScope === scope && writesFor(scope, collection, key).length)
            return wait();
    }
    try {
        const result = await send();
        flushIfPending(client);
        return result;
    }
    catch (error) {
        // A server must know that a write failed, so only user clients queue it.
        if (!isNetworkError(error) || client.secretKey || client.dataScope !== scope)
            throw error;
        const queued = wait();
        void flushPendingWrites(scope);
        return queued;
    }
}
export async function get(reference) {
    const { collection, key } = splitReference(reference);
    const params = isQuery(reference) ? queryParams(reference) : {};
    const queryString = encodeQuery({ path: collection, ...params });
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
        const page = { path: collection, ...params };
        if (!params.limit) {
            page.limit = String(PAGE_SIZE);
            page.offset = String(records.length);
        }
        const result = await reference.database.client.dataRequest(`${basePath(reference.database)}/rows?${encodeQuery(page)}`);
        records.push(...result.records);
        if (params.limit || result.records.length < PAGE_SIZE)
            return snapshotFromRecords(records);
    }
}
export async function set(reference, value) {
    const { collection, key } = splitReference(reference);
    if (key && hasIncrement(value))
        throw new BacletError("Use update() with increment(), on a row that exists.", 400);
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
    const { collection } = splitReference(reference);
    const key = createKey(reference.database.client);
    const body = { path: collection, key, value };
    const path = `${basePath(reference.database)}/rows`;
    // The key is chosen here, so sending the same row twice cannot add it twice.
    return withOfflineWrite(reference.database, reference, "POST", path, body, key, () => reference.database.client.dataRequest(path, { method: "POST", body }));
}
export async function update(reference, value) {
    const { collection, key } = splitReference(reference);
    if (!key)
        throw new BacletError("update() requires a keyed reference.", 400);
    // Sent twice, it would add twice. A batch has a request ID, so it cannot.
    if (hasIncrement(value)) {
        await writeBatch(reference.database).update(reference, value).commit();
        return { key };
    }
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
/** The waits before a batch is sent again when no answer came. */
const BATCH_WAITS_MS = [400, 1200, 3000];
/**
 * Collects up to 100 changes that happen together, or not at all. Give your own `requestId`, such as the
 * ID of the payment or the tap, and the same request happens once for 30 days, also after the app was
 * closed in between. A batch needs a connection: it never waits offline.
 */
export function writeBatch(database, options = {}) {
    const { client } = database;
    const requestId = options.requestId ?? createKey(client);
    const writes = [];
    const keyed = (reference, what) => {
        const { collection, key } = splitReference(reference);
        if (!key)
            throw new BacletError(`${what}() requires a keyed reference.`, 400);
        return { path: collection, key };
    };
    const batch = {
        push(reference, value) {
            const { collection, key = "" } = splitReference(reference);
            const chosen = key || createKey(client);
            writes.push({ op: "add", path: collection, key: chosen, value });
            return chosen;
        },
        update(reference, value, { ifVersion } = {}) {
            writes.push({ op: "update", ...keyed(reference, "update"), value, ...(ifVersion ? { ifVersion } : {}) });
            return batch;
        },
        remove(reference) {
            writes.push({ op: "remove", ...keyed(reference, "remove") });
            return batch;
        },
        async commit() {
            if (!writes.length)
                return { keys: [], repeated: false };
            for (let attempt = 0;; attempt += 1) {
                try {
                    const { keys, repeated } = await client.dataRequest(`${basePath(database)}/batch`, { method: "POST", body: { requestId, writes } });
                    return { keys, repeated };
                }
                catch (error) {
                    // No answer does not mean that nothing happened. The request ID makes asking again safe.
                    const silent = isNetworkError(error) || [502, 503, 504].includes(error.status);
                    if (!silent || attempt >= BATCH_WAITS_MS.length)
                        throw error;
                    await new Promise((resolve) => setTimeout(resolve, BATCH_WAITS_MS[attempt]));
                }
            }
        },
    };
    return batch;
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
/** Hands over values one after another, and none twice. */
function inOrder(show, onError) {
    let closed = false;
    let last = "";
    let complaint = "";
    let queue = Promise.resolve();
    const add = (load) => {
        queue = queue.then(async () => {
            if (closed)
                return;
            try {
                const value = await load();
                if (closed)
                    return;
                complaint = "";
                const text = JSON.stringify(value);
                if (text === last)
                    return;
                last = text;
                show(value);
            }
            catch (error) {
                fail(error);
            }
        });
        return queue;
    };
    // The same trouble again and again is told once.
    const fail = (error) => {
        const text = String(error);
        if (closed || text === complaint)
            return;
        complaint = text;
        last = "";
        onError?.(error);
    };
    return { add, fail, stop: () => { closed = true; } };
}
/**
 * Records that the signed-in user has seen a row, such as a chat, up to now. The time appears in
 * the row's `readBy` field for every participant. Needs a table with the participants rule.
 */
export async function markRead(reference) {
    const { collection, key } = splitReference(reference);
    if (!key)
        throw new BacletError("markRead() requires a keyed reference.", 400);
    await reference.database.client.dataRequest(`${basePath(reference.database)}/rows/${encodeURIComponent(key)}/read`, { method: "POST", body: { path: collection } });
}
/** The server forgets that someone is typing after 6 seconds, so it is repeated before that. */
const TYPING_REPEAT_MS = 3000;
/** Without another keystroke, typing ends. */
const TYPING_IDLE_MS = 4000;
/**
 * Shows who else is online and typing in a row, such as a chat. People count as online while
 * their app has any `onValue` or `onPresence` open.
 */
export function onPresence(reference, callback, onError) {
    const { client } = reference.database;
    const { key } = splitReference(reference);
    if (!key)
        throw new BacletError("onPresence() requires a keyed reference.", 400);
    const base = `/v1/projects/${client.projectID}/presence`;
    const people = inOrder(callback, onError);
    const unfollow = follow(client, { kind: "presence", path: reference.path }, {
        onData: (data) => void people.add(() => data),
        onError: people.fail,
        poll: () => people.add(async () => (await client.dataRequest(`${base}?${encodeQuery({ path: reference.path })}`)).people),
    });
    const unsubscribe = () => {
        people.stop();
        unfollow();
    };
    let sentAt = 0;
    let idle = null;
    const send = (typing) => {
        sentAt = typing ? Date.now() : 0;
        // Typing is only a hint. Failing to send it must never disturb the app.
        void client.dataRequest(base, { method: "POST", body: { path: reference.path, typing } }).catch(() => { });
    };
    const setTyping = (typing) => {
        if (idle)
            clearTimeout(idle);
        idle = null;
        if (!typing) {
            if (sentAt)
                send(false);
            return;
        }
        idle = setTimeout(() => setTyping(false), TYPING_IDLE_MS);
        if (Date.now() - sentAt >= TYPING_REPEAT_MS)
            send(true);
    };
    return {
        setTyping,
        stop: () => {
            setTyping(false);
            unsubscribe();
        },
    };
}
export function onValue(reference, callback, onError) {
    const database = reference.database;
    const params = isQuery(reference) ? queryParams(reference) : {};
    const scope = database.client.dataScope;
    const key = queryKey(database, reference, params);
    const normalized = isQuery(reference)
        ? reference
        : query(reference);
    const { collection, key: rowKey } = splitReference(reference);
    if (!listeners.has(key))
        listeners.set(key, new Set());
    listeners.get(key)?.add(callback);
    watched.set(key, { scope, table: collection, rowKey: rowKey || null, params });
    const cached = getCachedSnapshot(key);
    if (cached !== undefined)
        callback(shownSnapshot(cached, key, true));
    const fetchSnapshot = async () => (await get(normalized)).val();
    const { client } = database;
    const values = inOrder((value) => {
        if (client.dataScope !== scope) {
            // The user changed, so these rows must not reach the previous user's cache or listeners.
            callback(makeSnapshot(value, rowKey || null));
            return;
        }
        setCachedSnapshot(key, value);
        emit(key, value, false);
    }, onError);
    const unfollow = follow(client, { kind: "rows", path: reference.path, params }, {
        onData: (rows) => {
            flushIfPending(client);
            void values.add(() => {
                if (rowKey)
                    return rows[0] ?? null;
                // The stream carries one page. A bigger table is read in full instead.
                if (!params.limit && rows.length >= PAGE_SIZE)
                    return fetchSnapshot();
                return snapshotFromRecords(rows).val();
            });
        },
        onError: values.fail,
        poll: () => values.add(fetchSnapshot),
    });
    const unsubscribe = () => {
        values.stop();
        unfollow();
    };
    return () => {
        const others = listeners.get(key);
        others?.delete(callback);
        if (others && !others.size) {
            listeners.delete(key);
            watched.delete(key);
        }
        unsubscribe();
    };
}
// React Native has a window, but not one that can listen.
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("online", () => {
        for (const client of new Set(clients.values()))
            flushDatabaseWrites(client);
    });
}
