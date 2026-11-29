import { BacletError, getBaclet } from "../index.js";
import type { BacletClient } from "../index.js";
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

export interface QueryConstraint {
  readonly kind: "orderByChild" | "equalTo" | "startAfter" | "limitToLast";
  readonly field?: string;
  readonly value?: unknown;
}

export interface Query extends DatabaseReference {
  readonly constraints: readonly QueryConstraint[];
}

export interface DataSnapshot {
  key(): string | null;
  val(): unknown;
  exists(): boolean;
  fromCache: boolean;
}

export interface WriteResult {
  key: string;
}

type RecordValue = Record<string, unknown>;

const clients = new Map<string, BacletClient>();
const listeners = new Map<string, Set<(snapshot: DataSnapshot) => void>>();
const flushing = new Set<string>();

export function getDatabase(client: BacletClient = getBaclet()): Database {
  clients.set(client.publishableKey, client);
  return { client };
}

export function ref(database: Database, path: string): DatabaseReference {
  return { database, path: path.replace(/^\/+|\/+$/g, "") };
}

export function orderByChild(field: string): QueryConstraint {
  return { kind: "orderByChild", field };
}

export function equalTo(value: unknown): QueryConstraint {
  return { kind: "equalTo", value };
}

export function startAfter(value: unknown): QueryConstraint {
  return { kind: "startAfter", value };
}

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

function queryKey(
  database: Database,
  reference: DatabaseReference,
  params: Record<string, string> = {},
): string {
  return `${database.client.publishableKey}|${reference.path}|${JSON.stringify(params)}`;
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
  return makeSnapshot(value, null, fromCache);
}

function isBacletStatus(error: unknown, status: number): boolean {
  return error instanceof BacletError && error.status === status;
}

function isNetworkError(error: unknown): boolean {
  return !(error instanceof BacletError) || error.status === 0;
}

function createKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function emit(key: string, value: unknown, fromCache: boolean): void {
  const listenersForKey = listeners.get(key);
  if (!listenersForKey) return;
  const snapshot = makeSnapshot(value, null, fromCache);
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
      ...(typeof value === "object" && value !== null ? (value as RecordValue) : {}),
      key,
    };
  }

  setCachedSnapshot(baseKey, next);
  emit(baseKey, next, true);
}

async function flushPendingWrites(clientKey: string): Promise<void> {
  if (flushing.has(clientKey)) return;
  flushing.add(clientKey);

  try {
    for (const pending of listPendingWrites(clientKey)) {
      const client = clients.get(clientKey);
      if (!client) continue;
      try {
        await client.dataRequest(pending.path, {
          method: pending.method,
          body: pending.body,
        });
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

async function withOfflineWrite<T>(
  database: Database,
  reference: DatabaseReference,
  method: "POST" | "PATCH" | "DELETE",
  path: string,
  body: unknown,
  key: string,
  send: () => Promise<T>,
): Promise<T | WriteResult> {
  try {
    return await send();
  } catch (error) {
    if (!isNetworkError(error)) throw error;
    const pending: PendingDatabaseWrite = {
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

export async function get(reference: DatabaseReference | Query): Promise<DataSnapshot> {
  const { collection, key } = splitReference(reference);
  const params = isQuery(reference) ? queryParams(reference) : {};
  const queryString = new URLSearchParams({ path: collection, ...params }).toString();

  if (key) {
    const result = await reference.database.client.dataRequest<{ record: RecordValue }>(
      `${basePath(reference.database)}/rows/${encodeURIComponent(key)}?${queryString}`,
    );
    return makeSnapshot(result.record, key);
  }

  const result = await reference.database.client.dataRequest<{ records: RecordValue[] }>(
    `${basePath(reference.database)}/rows?${queryString}`,
  );
  return snapshotFromRecords(result.records);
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
  const key = createKey();
  return set(ref(reference.database, `${reference.path}/${key}`), value);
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

export function onValue(
  reference: DatabaseReference | Query,
  callback: (snapshot: DataSnapshot) => void,
  onError?: (error: unknown) => void,
): () => void {
  const database = reference.database;
  const params = isQuery(reference) ? queryParams(reference) : {};
  const key = queryKey(database, reference, params);
  const normalized: Query = isQuery(reference)
    ? reference
    : query(reference);

  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key)?.add(callback);

  const cached = getCachedSnapshot<unknown>(key);
  if (cached !== undefined) callback(makeSnapshot(cached, null, true));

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
    for (const clientKey of clients.keys()) void flushPendingWrites(clientKey);
  });
}
