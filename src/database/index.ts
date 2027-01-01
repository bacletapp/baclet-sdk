import { BacletError, getBaclet } from "../index.js";
import type { BacletClient } from "../index.js";
import { encodeQuery } from "../platform.js";
import { follow } from "../realtime/live.js";
import {
  enableDatabasePersistence as enableCachePersistence,
  enqueuePendingWrite,
  getCachedSnapshot,
  listPendingWrites,
  listRejectedWrites,
  removePendingWrite,
  replacePendingWrite,
  setCachedSnapshot,
  type PendingDatabaseWrite,
} from "../cache/index.js";
import { changeRow, changeRows, targetOf } from "./overlay.js";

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
  /** True while the rows include changes that the server has not confirmed yet. */
  hasPendingWrites: boolean;
}

export interface WriteResult {
  key: string;
}

/** A change made offline that the server refused later. */
export interface RejectedWrite {
  id: string;
  type: "push" | "set" | "update" | "remove";
  /** The row, such as `orders/8d3f...`. */
  path: string;
  /** What the app tried to save. Missing for `remove()`. */
  value?: unknown;
  /** Why the server refused it. */
  error: BacletError;
  createdAt: Date;
  /** Sends it again. Pass a value to send that instead. */
  retry(value?: unknown): void;
  /** Forgets it. */
  discard(): void;
}

type RecordValue = Record<string, unknown>;

/** The most rows the API returns in one request. */
const PAGE_SIZE = 1000;

const clients = new Map<string, BacletClient>();
const listeners = new Map<string, Set<(snapshot: DataSnapshot) => void>>();
const flushing = new Map<string, Promise<void>>();
/** Users whose writes were asked for again while they were being sent. */
const askedAgain = new Set<string>();

const FIRST_RESEND_MS = 5_000;
const LAST_RESEND_MS = 60_000;
const resends = new Map<string, { timer: ReturnType<typeof setTimeout> | null; wait: number }>();

/** What each group of listeners looks at, so waiting writes can be shown in it. */
const watched = new Map<string, { scope: string; table: string; rowKey: string | null; params: Record<string, string> }>();
const rejectionListeners = new Set<{ client: BacletClient; callback: (write: RejectedWrite) => void }>();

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

/**
 * Adds to a number that is in the database, so that two people who do it at once both count. Takes away
 * with a negative number. With `min`, nothing happens if the result would be lower, and the error has
 * status 412. Use text, such as `"0.1"`, for amounts that JavaScript cannot hold exactly.
 */
export function increment(by: number | string, options: { min?: number | string } = {}): { ".sv": { increment: number | string; min?: number | string } } {
  return { ".sv": { increment: by, ...(options.min === undefined ? {} : { min: options.min }) } };
}

function hasIncrement(value: unknown): boolean {
  return typeof value === "object" && value !== null && Object.values(value).some((field) => {
    const marker = (field as { ".sv"?: unknown } | null)?.[".sv"];
    return typeof marker === "object" && marker !== null;
  });
}

export function enableDatabasePersistence(
  storage?: Parameters<typeof enableCachePersistence>[0],
): () => void {
  const forget = enableCachePersistence(storage);
  // Changes from before the app was closed go out without waiting for something else to happen.
  for (const client of new Set(clients.values())) flushIfPending(client);
  return forget;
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
  hasPendingWrites = false,
): DataSnapshot {
  return {
    key: () => key,
    val: () => value,
    exists: () => value !== null && value !== undefined,
    list: () => rowsOf(value, key),
    fromCache,
    hasPendingWrites,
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

const userOf = (scope: string): string | null => scope.split("#")[1] ?? null;

function writesFor(scope: string, table: string, rowKey: string | null): PendingDatabaseWrite[] {
  return listPendingWrites(scope).filter((write) => {
    const target = targetOf(write);
    return target.table === table && (!rowKey || target.key === rowKey);
  });
}

/** Puts writes into rows that came from the server. */
function withWrites(value: unknown, key: string, writes: PendingDatabaseWrite[]): unknown {
  const view = watched.get(key);
  if (!view || !writes.length) return value;
  if (view.rowKey) return changeRow((value as RecordValue | null) ?? null, writes, userOf(view.scope));
  return snapshotFromRecords(changeRows(rowsOf(value, null), writes, view.params, userOf(view.scope))).val();
}

function shownSnapshot(value: unknown, key: string, fromCache: boolean): DataSnapshot {
  const view = watched.get(key);
  const writes = view ? writesFor(view.scope, view.table, view.rowKey) : [];
  return makeSnapshot(withWrites(value, key, writes), view?.rowKey ?? null, fromCache, writes.length > 0);
}

function emit(key: string, value: unknown, fromCache: boolean): void {
  const listenersForKey = listeners.get(key);
  if (!listenersForKey?.size) return;
  const snapshot = shownSnapshot(value, key, fromCache);
  for (const listener of listenersForKey) listener(snapshot);
}

/** Shows a table again after its waiting writes changed. */
function showAgain(scope: string, table: string): void {
  for (const [key, view] of watched) {
    if (view.scope !== scope || view.table !== table) continue;
    const saved = getCachedSnapshot<unknown>(key);
    if (saved !== undefined) emit(key, saved, true);
  }
}

/** The server has the write now, so it becomes part of the rows until the next ones arrive. */
function confirm(write: PendingDatabaseWrite): void {
  const { table, key: row } = targetOf(write);
  for (const [key, view] of watched) {
    if (view.scope !== write.clientKey || view.table !== table || (view.rowKey && view.rowKey !== row)) continue;
    const saved = getCachedSnapshot<unknown>(key);
    if (saved !== undefined) setCachedSnapshot(key, withWrites(saved, key, [write]));
  }
  removePendingWrite(write.id);
}

async function sendPendingWrite(client: BacletClient, pending: PendingDatabaseWrite): Promise<string> {
  const { table, key } = targetOf(pending);
  const create = async (): Promise<string> => {
    const rows = `/v1/projects/${client.projectID}/database/rows`;
    try {
      return (await client.dataRequest<WriteResult>(rows, { method: "POST", body: pending.body }))?.key ?? key;
    } catch (error) {
      if (!isBacletStatus(error, 409)) throw error;
      // It may have arrived the first time, with only the answer lost on the way.
      await client.dataRequest(`${rows}/${encodeURIComponent(key)}?${encodeQuery({ path: table })}`).catch((missing) => {
        throw isBacletStatus(missing, 404) ? error : missing;
      });
      return key;
    }
  };
  if (pending.method === "POST") return create();
  try {
    await client.dataRequest(pending.path, { method: pending.method, body: pending.body });
  } catch (error) {
    if (!isBacletStatus(error, 404)) throw error;
    // The row is gone already, which is what remove() asked for.
    if (pending.method === "DELETE") return key;
    // set() creates the row when it does not exist. Its body has the key, update()'s does not.
    if (!(pending.body as { key?: string } | undefined)?.key) throw error;
    return create();
  }
  return key;
}

/** Trouble that passes by itself. Anything else is the server's answer. */
function isPassing(error: unknown): boolean {
  if (isNetworkError(error)) return true;
  const { status } = error as BacletError;
  return status === 401 || status === 408 || status === 429 || status >= 500;
}

function resendLater(clientKey: string): void {
  const resend = resends.get(clientKey) ?? { timer: null, wait: FIRST_RESEND_MS };
  resends.set(clientKey, resend);
  if (resend.timer) return;
  resend.timer = setTimeout(() => {
    resend.timer = null;
    resend.wait = Math.min(resend.wait * 2, LAST_RESEND_MS);
    void flushPendingWrites(clientKey);
  }, resend.wait);
  // Waiting must not keep a script from ending.
  (resend.timer as { unref?: () => void }).unref?.();
}

function reject(client: BacletClient, write: PendingDatabaseWrite, error: BacletError): void {
  const { table, key } = targetOf(write);
  const creates = Boolean((write.body as { key?: string } | undefined)?.key);
  // Later changes to a row that was never created cannot work either.
  const lost = creates ? writesFor(write.clientKey, table, key).filter((one) => one.createdAt >= write.createdAt) : [write];
  for (const one of lost) {
    const refused = { ...one, rejected: { status: error.status, message: error.message } };
    replacePendingWrite(refused);
    let heard = false;
    for (const listener of rejectionListeners) {
      if (listener.client.dataScope !== write.clientKey) continue;
      heard = true;
      listener.callback(describeRejected(client, refused));
    }
    if (!heard) console.warn(`Baclet refused a change to ${table}/${key} that was made offline: ${error.message} Use onWriteRejected() to handle this.`);
  }
  showAgain(write.clientKey, table);
}

function describeRejected(client: BacletClient, write: PendingDatabaseWrite): RejectedWrite {
  const { table, key } = targetOf(write);
  const body = write.body as { key?: string; value?: unknown } | undefined;
  return {
    id: write.id,
    type: write.method === "POST" ? "push" : write.method === "DELETE" ? "remove" : body?.key ? "set" : "update",
    path: `${table}/${key}`,
    ...(write.method === "DELETE" ? {} : { value: body?.value }),
    error: new BacletError(write.rejected?.message ?? "", write.rejected?.status ?? 0),
    createdAt: new Date(write.createdAt),
    retry: (value) => {
      if (!listRejectedWrites(write.clientKey).some((one) => one.id === write.id)) return;
      const { rejected: _, ...again } = write;
      replacePendingWrite(value === undefined ? again : { ...again, body: { ...body, value } });
      showAgain(write.clientKey, table);
      void flushPendingWrites(write.clientKey);
    },
    discard: () => {
      if (listRejectedWrites(write.clientKey).some((one) => one.id === write.id)) removePendingWrite(write.id);
    },
  };
}

/**
 * Calls back when the server refuses a change that was made offline, for example because the
 * person lost access meanwhile. The change is no longer shown, but it is kept until the app calls
 * `retry()` or `discard()`. Refusals from before this call are delivered too.
 */
export function onWriteRejected(database: Database, callback: (write: RejectedWrite) => void): () => void {
  const { client } = database;
  const listener = { client, callback };
  rejectionListeners.add(listener);
  const earlier = listRejectedWrites(client.dataScope);
  void Promise.resolve().then(() => {
    if (!rejectionListeners.has(listener)) return;
    for (const write of earlier) callback(describeRejected(client, write));
  });
  return () => {
    rejectionListeners.delete(listener);
  };
}

/** How many of the signed-in person's changes still wait for a connection. Ask before signing out. */
export function countPendingWrites(database: Database): number {
  return listPendingWrites(database.client.dataScope).length;
}

function flushPendingWrites(clientKey: string): Promise<void> {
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

async function sendWaiting(clientKey: string): Promise<void> {
  for (;;) {
    const pending = listPendingWrites(clientKey)[0];
    const client = clients.get(clientKey);
    // Someone else may have signed in since. Their account must not send this write.
    if (!pending || !client || client.dataScope !== clientKey) return;
    try {
      const key = await sendPendingWrite(client, pending);
      confirm(pending);
      resends.delete(clientKey);
      followNewKey(pending, key);
    } catch (error) {
      if (client.dataScope !== clientKey) return;
      if (isPassing(error)) {
        // The connection may have come back while this attempt was failing.
        if (askedAgain.delete(clientKey)) continue;
        return resendLater(clientKey);
      }
      reject(client, pending, error as BacletError);
    }
  }
}

/** A table that counts its keys up gives the row another key than the app chose. */
function followNewKey(created: PendingDatabaseWrite, key: string): void {
  const { table, key: old } = targetOf(created);
  if (key === old) return;
  for (const write of writesFor(created.clientKey, table, old)) {
    const body = write.body as { key?: string };
    replacePendingWrite({ ...write, path: write.path.replace(/[^/]*$/, encodeURIComponent(key)), body: { ...body, ...(body.key ? { key } : {}) } });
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
  const { client } = database;
  const scope = client.dataScope;
  const { collection } = splitReference(reference);
  const wait = (): WriteResult => {
    clients.set(scope, client);
    enqueuePendingWrite({ id: createKey(client), clientKey: scope, method, path, body, createdAt: Date.now() });
    showAgain(scope, collection);
    return { key };
  };

  // Changes to one row go out in the order they were made, or an older one would win.
  if (!client.secretKey && writesFor(scope, collection, key).length) {
    clients.set(scope, client);
    await flushPendingWrites(scope);
    if (client.dataScope === scope && writesFor(scope, collection, key).length) return wait();
  }

  try {
    const result = await send();
    flushIfPending(client);
    return result;
  } catch (error) {
    // A server must know that a write failed, so only user clients queue it.
    if (!isNetworkError(error) || client.secretKey || client.dataScope !== scope) throw error;
    const queued = wait();
    void flushPendingWrites(scope);
    return queued;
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
  if (key && hasIncrement(value)) throw new BacletError("Use update() with increment(), on a row that exists.", 400);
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

  // Sent twice, it would add twice. A batch has a request ID, so it cannot.
  if (hasIncrement(value)) {
    await writeBatch(reference.database).update(reference, value).commit();
    return { key };
  }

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

export interface BatchResult {
  /** The row of each change, in the order you made them. */
  keys: string[];
  /** The same request was done before, so nothing happened now. `keys` are the rows from then. */
  repeated: boolean;
}

/** Several changes that happen together, or not at all. Make one with `writeBatch()`. */
export interface WriteBatch {
  /** Adds a row and returns its key, so that other rows of the batch can point at it. */
  push(reference: DatabaseReference, value: RecordValue): string;
  update(reference: DatabaseReference, value: RecordValue, options?: { ifVersion?: string }): WriteBatch;
  remove(reference: DatabaseReference): WriteBatch;
  /** Sends the changes. Calling it again after an error is safe: they never happen twice. */
  commit(): Promise<BatchResult>;
}

/** The waits before a batch is sent again when no answer came. */
const BATCH_WAITS_MS = [400, 1200, 3000];

/**
 * Collects up to 100 changes that happen together, or not at all. Give your own `requestId`, such as the
 * ID of the payment or the tap, and the same request happens once for 30 days, also after the app was
 * closed in between. A batch needs a connection: it never waits offline.
 */
export function writeBatch(database: Database, options: { requestId?: string } = {}): WriteBatch {
  const { client } = database;
  const requestId = options.requestId ?? createKey(client);
  const writes: Record<string, unknown>[] = [];
  const keyed = (reference: DatabaseReference, what: string) => {
    const { collection, key } = splitReference(reference);
    if (!key) throw new BacletError(`${what}() requires a keyed reference.`, 400);
    return { path: collection, key };
  };
  const batch: WriteBatch = {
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
      if (!writes.length) return { keys: [], repeated: false };
      for (let attempt = 0; ; attempt += 1) {
        try {
          const { keys, repeated } = await client.dataRequest<BatchResult>(`${basePath(database)}/batch`, { method: "POST", body: { requestId, writes } });
          return { keys, repeated };
        } catch (error) {
          // No answer does not mean that nothing happened. The request ID makes asking again safe.
          const silent = isNetworkError(error) || [502, 503, 504].includes((error as BacletError).status);
          if (!silent || attempt >= BATCH_WAITS_MS.length) throw error;
          await new Promise((resolve) => setTimeout(resolve, BATCH_WAITS_MS[attempt]));
        }
      }
    },
  };
  return batch;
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

/** Hands over values one after another, and none twice. */
function inOrder<T>(show: (value: T) => void, onError?: (error: unknown) => void) {
  let closed = false;
  let last = "";
  let complaint = "";
  let queue: Promise<void> = Promise.resolve();
  const add = (load: () => T | Promise<T>): Promise<void> => {
    queue = queue.then(async () => {
      if (closed) return;
      try {
        const value = await load();
        if (closed) return;
        complaint = "";
        const text = JSON.stringify(value);
        if (text === last) return;
        last = text;
        show(value);
      } catch (error) {
        fail(error);
      }
    });
    return queue;
  };
  // The same trouble again and again is told once.
  const fail = (error: unknown) => {
    const text = String(error);
    if (closed || text === complaint) return;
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

  const people = inOrder(callback, onError);
  const unfollow = follow(client, { kind: "presence", path: reference.path }, {
    onData: (data) => void people.add(() => data as unknown as PresencePerson[]),
    onError: people.fail,
    poll: () => people.add(async () => (await client.dataRequest<{ people: PresencePerson[] }>(`${base}?${encodeQuery({ path: reference.path })}`)).people),
  });
  const unsubscribe = () => {
    people.stop();
    unfollow();
  };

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

  const { collection, key: rowKey } = splitReference(reference);
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key)?.add(callback);
  watched.set(key, { scope, table: collection, rowKey: rowKey || null, params });

  const cached = getCachedSnapshot<unknown>(key);
  if (cached !== undefined) callback(shownSnapshot(cached, key, true));

  const fetchSnapshot = async () => (await get(normalized)).val();

  const { client } = database;
  const values = inOrder<unknown>((value) => {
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
        if (rowKey) return rows[0] ?? null;
        // The stream carries one page. A bigger table is read in full instead.
        if (!params.limit && rows.length >= PAGE_SIZE) return fetchSnapshot();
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
    for (const client of new Set(clients.values())) flushDatabaseWrites(client);
  });
}
