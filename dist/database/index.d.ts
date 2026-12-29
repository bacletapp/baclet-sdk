import type { BacletClient } from "../index.js";
import { enableDatabasePersistence as enableCachePersistence } from "../cache/index.js";
export interface Database {
    readonly client: BacletClient;
}
export interface DatabaseReference {
    readonly database: Database;
    readonly path: string;
}
export interface QueryConstraint {
    readonly kind: "orderByChild" | "equalTo" | "startAfter" | "limitToFirst" | "limitToLast";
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
export declare function getDatabase(client?: BacletClient): Database;
export declare function ref(database: Database, path: string): DatabaseReference;
/** Sorts by a field. Pass "desc" for the largest or newest rows first. */
export declare function orderByChild(field: string, direction?: "asc" | "desc"): QueryConstraint;
export declare function equalTo(value: unknown): QueryConstraint;
export declare function startAfter(value: unknown): QueryConstraint;
/** Returns at most this many rows, from the start of the order. */
export declare function limitToFirst(limit: number): QueryConstraint;
/**
 * The original name of `limitToFirst`, kept because existing apps use it. It does not reverse
 * the order. For the newest rows use `orderByChild("createdAt", "desc")` with `limitToFirst`.
 */
export declare function limitToLast(limit: number): QueryConstraint;
export declare function query(reference: DatabaseReference, ...constraints: QueryConstraint[]): Query;
export declare function serverTimestamp(): Record<string, string>;
export declare function enableDatabasePersistence(storage?: Parameters<typeof enableCachePersistence>[0]): () => void;
/** Sends writes that the client's current user queued while offline. */
export declare function flushDatabaseWrites(client?: BacletClient): void;
export declare function get(reference: DatabaseReference | Query): Promise<DataSnapshot>;
export declare function set(reference: DatabaseReference, value: unknown): Promise<WriteResult>;
export declare function push(reference: DatabaseReference, value: unknown): Promise<WriteResult>;
export declare function update(reference: DatabaseReference, value: RecordValue): Promise<WriteResult>;
export declare function remove(reference: DatabaseReference): Promise<void>;
export declare function runTransaction(reference: DatabaseReference, updater: (current: unknown) => unknown): Promise<WriteResult>;
export declare function onValue(reference: DatabaseReference | Query, callback: (snapshot: DataSnapshot) => void, onError?: (error: unknown) => void): () => void;
export {};
