import { BacletError, getBaclet } from "../index.js";
import type { BacletClient } from "../index.js";
import { encodeQuery } from "../platform.js";
import { subscribeSnapshot } from "../realtime/index.js";
import {
  enableDatabasePersistence as enableCachePersistence,
  enqueuePendingWrite,
  getCachedSnapshot,
  listPendingWrites,
  removePendingWrite,
  setCachedSnapshot,
  type PendingDatabaseWrite,
} from "../cache/index.js";

export interface Database {
  readonly client: BacletClient;
}

export interface DatabaseReference {
  readonly database: Database;
  readonly path: string;
}

export type WhereOperator = "==" | "!=" | ">" | ">=" | "<" | "<=" | "in";

export interface QueryConstraint {
  readonly kind: "where" | "orderByChild" | "equalTo" | "startAfter" | "limitToFirst" | "limitToLast";
  readonly field?: string;
  readonly op?: WhereOperator;
  readonly value?: unknown;
}

export interface Query extends DatabaseReference {
  readonly constraints: readonly QueryConstraint[];
}

export interface DataSnapshot {
  key(): string | null;
  val(): unknown;
  exists(): boolean;
  /** The rows in query order. */
  list(): Record<string, unknown>[];
  fromCache: boolean;
}

export interface WriteResult {
  key: string;
}

type RecordValue = Record<string, unknown>;

/** The most rows the API returns in one request. */
const PAGE_SIZE = 1000;

const clients = new Map<string, BacletClient>();
const listeners = new Map<string, Set<(snapshot: DataSnapshot) => void>>();
const flushing = new Set<string>();

export function getDatabase(client: BacletClient = getBaclet()): Database {
  if (typeof window !== "undefined") clients.set(client.dataScope, client);
  return { client };
}

export function ref(database: Database, path: string): DatabaseReference {
  return { database, path: path.replace(/^\/+|\/+$/g, "") };
}

/**
 * Keeps rows whose field matches. Use several to narrow further, and add `orderByChild` to sort
 * by any field: `where("chatId", "==", id), orderByChild("createdAt", "desc")`.
 */
export function where(field: string, op: WhereOperator, value: unknown): QueryConstraint {
  return { kind: "where", field, op, value };
}

/** Sorts by a field. Pass "desc" for the largest or newest rows first. */
export function orderByChild(field: string, direction: "asc" | "desc" = "asc"): QueryConstraint {
  return { kind: "orderByChild", field, value: direction };
}

export function equalTo(value: unknown): QueryConstraint {
  return { kind: "equalTo", value };
}

export function startAfter(value: unknown): QueryConstraint {
  return { kind: "startAfter", value };
}

/** Returns at most this many rows, from the start of the order. */
export function limitToFirst(limit: number): QueryConstraint {
  return { kind: "limitToFirst", value: limit };
}

/**
 * The original name of `limitToFirst`, kept because existing apps use it. It does not reverse
 * the order. For the newest rows use `orderByChild("createdAt", "desc")` with `limitToFirst`.
 */
export function limitToLast(limit: number): QueryConstraint {
  return { kind: "limitToLast", value: limit };
}

export function query(
  reference: DatabaseReference,
  ...constraints: QueryConstraint[]
): Query {
  return { ...reference, constraints };
}

export function serverTimestamp(): Record<string, string> {
  return { ".sv": "timestamp" };
}

export function enableDatabasePersistence(
  storage?: Parameters<typeof enableCachePersistence>[0],
): () => void {
  return enableCachePersistence(storage);
}

function isQuery(reference: DatabaseReference): reference is Query {
  return Array.isArray((reference as Query).constraints);
}

function splitReference(reference: DatabaseReference): { collection: string; key: string } {
  const parts = reference.path.split("/").filter(Boolean);
  return { collection: parts[0] ?? "", key: parts.slice(1).join("/") };
}

function basePath(database: Database): string {
  return `/v1/projects/${database.client.projectID}/database`;
}

function queryParams(reference: Query): Record<string, string> {
  const params: Record<string, string> = {};
  const conditions: unknown[] = [];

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
      if (constraint.value === "desc") params.desc = "true";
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

  if (conditions.length) params.where = JSON.stringify(conditions);
  return params;
}

function queryKey(
  database: Database,
  reference: DatabaseReference,
  params: Record<string, string> = {},
): string {
  return `${database.client.dataScope}|${reference.path}|${JSON.stringify(params)}`;
}

// Objects sort keys that look like numbers, so the order of a query's rows is kept beside them.
const rowOrder = new WeakMap<object, RecordValue[]>();

function rowsOf(value: unknown, key: string | null): RecordValue[] {
  if (typeof value !== "object" || value === null) return [];
  if (key) return [value as RecordValue];
  // A copy, because apps often reverse or sort the list in place.
  return [...(rowOrder.get(value) ?? (Object.values(value) as RecordValue[]))];
}

function makeSnapshot(
  value: unknown,
  key: string | null = null,
  fromCache = false,
): DataSnapshot {
  return {
    key: () => key,
    val: () => value,
    exists: () => value !== null && value !== undefined,
    list: () => rowsOf(value, key),
    fromCache,
  };
}

function snapshotFromRecords(
  records: RecordValue[],
  fromCache = false,
): DataSnapshot {
  const value: RecordValue = {};
  for (const record of records) {
    const key = String(record.key ?? "");
    if (key) value[key] = record;
  }
  rowOrder.set(value, records);
  return makeSnapshot(value, null, fromCache);
}

function isBacletStatus(error: unknown, status: number): boolean {
  return error instanceof BacletError && error.status === status;
}

function isNetworkError(error: unknown): boolean {
  return !(error instanceof BacletError) || error.status === 0;
}

function createKey(client: BacletClient): string {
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

function emit(key: string, value: unknown, fromCache: boolean, rowKey: string | null = null): void {
  const listenersForKey = listeners.get(key);
  if (!listenersForKey) return;
  const snapshot = makeSnapshot(value, rowKey, fromCache);
  for (const listener of listenersForKey) listener(snapshot);
}

function optimisticApply(
  database: Database,
  reference: DatabaseReference,
  method: "POST" | "PATCH" | "DELETE",
  value: unknown,
  key: string,
): void {
  const { collection } = splitReference(reference);
  const baseKey = queryKey(database, ref(database, collection));
  const cached = getCachedSnapshot<RecordValue>(baseKey);
  if (!cached) return;

  const next = { ...cached };
  if (method === "DELETE") {
    delete next[key];
  } else if (method === "POST" || method === "PATCH") {
    next[key] = {
      ...(next[key] as RecordValue | undefined),
      ...(typeof value === "object" && value !== null ? (value as RecordValue) : {}),
      key,
    };
  }

  setCachedSnapshot(baseKey, next);
  emit(baseKey, next, true);
}

async function sendPendingWrite(client: BacletClient, pending: PendingDatabaseWrite): Promise<void> {
  try {
    await client.dataRequest(pending.path, { method: pending.method, body: pending.body });
  } catch (error) {
    // set() creates the row when it does not exist. Its body has the key, update()'s does not.
    const creates = pending.method === "PATCH" && Boolean((pending.body as { key?: string } | undefined)?.key);
    if (!creates || !isBacletStatus(error, 404)) throw error;
    await client.dataRequest(pending.path.replace(/\/[^/]*$/, ""), { method: "POST", body: pending.body });
  }
}

async function flushPendingWrites(clientKey: string): Promise<void> {
  if (flushing.has(clientKey)) return;
  flushing.add(clientKey);

  try {
    for (const pending of listPendingWrites(clientKey)) {
      const client = clients.get(clientKey);
      // Someone else may have signed in since. Their account must not send this write.
      if (!client || client.dataScope !== clientKey) break;
      try {
        await sendPendingWrite(client, pending);
        removePendingWrite(pending.id);
      } catch (error) {
        if (isNetworkError(error)) break;
        removePendingWrite(pending.id);
      }
    }
  } finally {
    flushing.delete(clientKey);
  }
}

/** Sends writes that the client's current user queued while offline. */
export function flushDatabaseWrites(client: BacletClient = getBaclet()): void {
  clients.set(client.dataScope, client);
  void flushPendingWrites(client.dataScope);
}

/** The server just answered, so writes queued while offline can go out. Not every platform reports being online. */
function flushIfPending(client: BacletClient): void {
  if (listPendingWrites(client.dataScope).length) flushDatabaseWrites(client);
}

async function withOfflineWrite<T>(
  database: Database,
  reference: DatabaseReference,
  method: "POST" | "PATCH" | "DELETE",
  path: string,
  body: unknown,
  key: string,
  send: () => Promise<T>,
): Promise<T | WriteResult> {
  const scope = database.client.dataScope;
  try {
    const result = await send();
    flushIfPending(database.client);
    return result;
  } catch (error) {
    // A server must know that a write failed, so only user clients queue it.
    if (!isNetworkError(error) || database.client.secretKey || database.client.dataScope !== scope) throw error;
    const pending: PendingDatabaseWrite = {
      id: createKey(database.client),
      clientKey: scope,
      method,
      path,
      body,
      createdAt: Date.now(),
    };
    enqueuePendingWrite(pending);
    optimisticApply(database, reference, method, (body as { value?: unknown }).value, key);
    flushDatabaseWrites(database.client);
    return { key };
  }
}

export async function get(reference: DatabaseReference | Query): Promise<DataSnapshot> {
  const { collection, key } = splitReference(reference);
  const params = isQuery(reference) ? queryParams(reference) : {};
  const queryString = encodeQuery({ path: collection, ...params });

  if (key) {
    try {
      const result = await reference.database.client.dataRequest<{ record: RecordValue }>(
        `${basePath(reference.database)}/rows/${encodeURIComponent(key)}?${queryString}`,
      );
      return makeSnapshot(result.record, key);
    } catch (error) {
      if (isBacletStatus(error, 404)) return makeSnapshot(null, key);
      throw error;
    }
  }

  // Without a limit the caller wants every row, so read them page by page.
  const records: RecordValue[] = [];
  for (;;) {
    const page: Record<string, string> = { path: collection, ...params };
    if (!params.limit) {
      page.limit = String(PAGE_SIZE);
      page.offset = String(records.length);
    }
    const result = await reference.database.client.dataRequest<{ records: RecordValue[] }>(
      `${basePath(reference.database)}/rows?${encodeQuery(page)}`,
    );
    records.push(...result.records);
    if (params.limit || result.records.length < PAGE_SIZE) return snapshotFromRecords(records);
  }
}

export async function set(
  reference: DatabaseReference,
  value: unknown,
): Promise<WriteResult> {
  const { collection, key } = splitReference(reference);
  if (!key) return push(reference, value);

  const body = { path: collection, key, value };
  const path = `${basePath(reference.database)}/rows/${encodeURIComponent(key)}`;

  return withOfflineWrite(
    reference.database,
    reference,
    "PATCH",
    path,
    body,
    key,
    async () => {
      try {
        return await reference.database.client.dataRequest<WriteResult>(path, {
          method: "PATCH",
          body,
        });
      } catch (error) {
        if (!isBacletStatus(error, 404)) throw error;
        return reference.database.client.dataRequest<WriteResult>(
          `${basePath(reference.database)}/rows`,
          { method: "POST", body },
        );
      }
    },
  );
}

export async function push(
  reference: DatabaseReference,
  value: unknown,
): Promise<WriteResult> {
  const { collection } = splitReference(reference);
  const key = createKey(reference.database.client);
  const body = { path: collection, key, value };
  const path = `${basePath(reference.database)}/rows`;
  // The key is chosen here, so sending the same row twice cannot add it twice.
  return withOfflineWrite(reference.database, reference, "POST", path, body, key, () =>
    reference.database.client.dataRequest<WriteResult>(path, { method: "POST", body }),
  );
}

export async function update(
  reference: DatabaseReference,
  value: RecordValue,
): Promise<WriteResult> {
  const { collection, key } = splitReference(reference);
  if (!key) throw new BacletError("update() requires a keyed reference.", 400);

  const body = { path: collection, value };
  const path = `${basePath(reference.database)}/rows/${encodeURIComponent(key)}`;

  return withOfflineWrite(
    reference.database,
    reference,
    "PATCH",
    path,
    body,
    key,
    () =>
      reference.database.client.dataRequest<WriteResult>(path, {
        method: "PATCH",
        body,
      }),
  );
}

export async function remove(reference: DatabaseReference): Promise<void> {
  const { collection, key } = splitReference(reference);
  if (!key) throw new BacletError("remove() requires a keyed reference.", 400);

  const body = { path: collection };
  const path = `${basePath(reference.database)}/rows/${encodeURIComponent(key)}`;

  await withOfflineWrite(
    reference.database,
    reference,
    "DELETE",
    path,
    body,
    key,
    async () => {
      await reference.database.client.dataRequest(path, {
        method: "DELETE",
        body,
      });
      return { key };
    },
  );
}

export async function runTransaction(
  reference: DatabaseReference,
  updater: (current: unknown) => unknown,
): Promise<WriteResult> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const snapshot = await get(reference);
    const current = snapshot.val();
    const version =
      typeof current === "object" && current !== null
        ? (current as RecordValue)._version
        : undefined;
    const next = updater(current);
    const { collection, key } = splitReference(reference);

    if (!key) throw new BacletError("runTransaction() requires a keyed reference.", 400);

    const body = { path: collection, key, value: next, ifVersion: version };

    try {
      if (current === null) {
        return await reference.database.client.dataRequest<WriteResult>(
          `${basePath(reference.database)}/rows`,
          { method: "POST", body: { path: collection, key, value: next } },
        );
      }
      return await reference.database.client.dataRequest<WriteResult>(
        `${basePath(reference.database)}/transactions`,
        { method: "POST", body },
      );
    } catch (error) {
      if (isBacletStatus(error, 409)) continue;
      throw error;
    }
  }

  throw new BacletError("Transaction failed after too many conflicts.", 409);
}

interface RowChanges {
  set: RecordValue[];
  at: number[];
  remove: string[];
}

/** Puts changed rows at their new positions. The others keep their order. */
function applyChanges(rows: RecordValue[], changes: RowChanges): RecordValue[] {
  const gone = new Set([...changes.remove, ...changes.set.map((row) => String(row.key))]);
  const next = rows.filter((row) => !gone.has(String(row.key)));
  changes.set.forEach((row, index) => next.splice(changes.at[index], 0, row));
  return next;
}

/**
 * Records that the signed-in user has seen a row, such as a chat, up to now. The time appears in
 * the row's `readBy` field for every participant. Needs a table with the participants rule.
 */
export async function markRead(reference: DatabaseReference): Promise<void> {
  const { collection, key } = splitReference(reference);
  if (!key) throw new BacletError("markRead() requires a keyed reference.", 400);
  await reference.database.client.dataRequest(
    `${basePath(reference.database)}/rows/${encodeURIComponent(key)}/read`,
    { method: "POST", body: { path: collection } },
  );
}

export interface PresencePerson {
  userId: string;
  online: boolean;
  typing: boolean;
}

export interface Presence {
  /** Call it on every keystroke. It tells the others at most every few seconds. */
  setTyping(typing: boolean): void;
  stop(): void;
}

/** The server forgets that someone is typing after 6 seconds, so it is repeated before that. */
const TYPING_REPEAT_MS = 3000;
/** Without another keystroke, typing ends. */
const TYPING_IDLE_MS = 4000;

/**
 * Shows who else is online and typing in a row, such as a chat. People count as online while
 * their app has any `onValue` or `onPresence` open.
 */
export function onPresence(
  reference: DatabaseReference,
  callback: (people: PresencePerson[]) => void,
  onError?: (error: unknown) => void,
): Presence {
  const { client } = reference.database;
  const { key } = splitReference(reference);
  if (!key) throw new BacletError("onPresence() requires a keyed reference.", 400);
  const base = `/v1/projects/${client.projectID}/presence`;

  const unsubscribe = subscribeSnapshot<PresencePerson[]>({
    apiUrl: client.apiUrl,
    projectID: client.projectID,
    publishableKey: client.publishableKey,
    path: reference.path,
    openStream: client.platform?.openStream,
    endpoint: "presence/events",
    event: "presence",
    getToken: async () => (await client.getSession())?.tokens.access_token ?? null,
    fetchSnapshot: async () => {
      return (await client.dataRequest<{ people: PresencePerson[] }>(`${base}?${encodeQuery({ path: reference.path })}`)).people;
    },
    onSnapshot: callback,
    onError,
    pollOnly: Boolean(client.secretKey),
  });

  let sentAt = 0;
  let idle: ReturnType<typeof setTimeout> | null = null;
  const send = (typing: boolean) => {
    sentAt = typing ? Date.now() : 0;
    // Typing is only a hint. Failing to send it must never disturb the app.
    void client.dataRequest(base, { method: "POST", body: { path: reference.path, typing } }).catch(() => {});
  };
  const setTyping = (typing: boolean) => {
    if (idle) clearTimeout(idle);
    idle = null;
    if (!typing) {
      if (sentAt) send(false);
      return;
    }
    idle = setTimeout(() => setTyping(false), TYPING_IDLE_MS);
    if (Date.now() - sentAt >= TYPING_REPEAT_MS) send(true);
  };

  return {
    setTyping,
    stop: () => {
      setTyping(false);
      unsubscribe();
    },
  };
}

export function onValue(
  reference: DatabaseReference | Query,
  callback: (snapshot: DataSnapshot) => void,
  onError?: (error: unknown) => void,
): () => void {
  const database = reference.database;
  const params = isQuery(reference) ? queryParams(reference) : {};
  const scope = database.client.dataScope;
  const key = queryKey(database, reference, params);
  const normalized: Query = isQuery(reference)
    ? reference
    : query(reference);

  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key)?.add(callback);

  const { key: rowKey } = splitReference(reference);
  const cached = getCachedSnapshot<unknown>(key);
  if (cached !== undefined) callback(makeSnapshot(cached, rowKey || null, true));

  const fetchSnapshot = async () => (await get(normalized)).val();

  // The rows as last streamed. A message with only the changed rows builds on them.
  let streamed: RecordValue[] = [];

  const unsubscribe = subscribeSnapshot({
    apiUrl: database.client.apiUrl,
    projectID: database.client.projectID,
    publishableKey: database.client.publishableKey,
    path: reference.path,
    params,
    openStream: database.client.platform?.openStream,
    parse: (message) => {
      flushIfPending(database.client);
      const records = message as RecordValue[];
      streamed = records;
      if (rowKey) return records[0] ?? null;
      // The stream carries one page. A bigger table is read in full instead.
      if (!params.limit && records.length >= PAGE_SIZE) return fetchSnapshot();
      return snapshotFromRecords(records).val();
    },
    parseChanges: (message) => {
      streamed = applyChanges(streamed, message as RowChanges);
      return rowKey ? (streamed[0] ?? null) : snapshotFromRecords(streamed).val();
    },
    getToken: async () => {
      const session = await database.client.getSession();
      return session?.tokens.access_token ?? null;
    },
    fetchSnapshot,
    onSnapshot: (value) => {
      if (database.client.dataScope !== scope) {
        // The user changed, so these rows must not reach the previous user's cache or listeners.
        callback(makeSnapshot(value, rowKey || null));
        return;
      }
      setCachedSnapshot(key, value);
      emit(key, value, false, rowKey || null);
    },
    onError,
    pollOnly: Boolean(database.client.secretKey),
  });

  return () => {
    listeners.get(key)?.delete(callback);
    unsubscribe();
  };
}

// React Native has a window, but not one that can listen.
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("online", () => {
    for (const client of new Set(clients.values())) flushDatabaseWrites(client);
  });
}
