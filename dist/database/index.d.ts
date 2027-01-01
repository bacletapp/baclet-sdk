import { BacletError } from "../index.js";
import type { BacletClient } from "../index.js";
import { enableDatabasePersistence as enableCachePersistence } from "../cache/index.js";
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
export declare function getDatabase(client?: BacletClient): Database;
export declare function ref(database: Database, path: string): DatabaseReference;
/**
 * Keeps rows whose field matches. Use several to narrow further, and add `orderByChild` to sort
 * by any field: `where("chatId", "==", id), orderByChild("createdAt", "desc")`.
 */
export declare function where(field: string, op: WhereOperator, value: unknown): QueryConstraint;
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
/**
 * Adds to a number that is in the database, so that two people who do it at once both count. Takes away
 * with a negative number. With `min`, nothing happens if the result would be lower, and the error has
 * status 412. Use text, such as `"0.1"`, for amounts that JavaScript cannot hold exactly.
 */
export declare function increment(by: number | string, options?: {
    min?: number | string;
}): {
    ".sv": {
        increment: number | string;
        min?: number | string;
    };
};
export declare function enableDatabasePersistence(storage?: Parameters<typeof enableCachePersistence>[0]): () => void;
/**
 * Calls back when the server refuses a change that was made offline, for example because the
 * person lost access meanwhile. The change is no longer shown, but it is kept until the app calls
 * `retry()` or `discard()`. Refusals from before this call are delivered too.
 */
export declare function onWriteRejected(database: Database, callback: (write: RejectedWrite) => void): () => void;
/** How many of the signed-in person's changes still wait for a connection. Ask before signing out. */
export declare function countPendingWrites(database: Database): number;
/** Sends writes that the client's current user queued while offline. */
export declare function flushDatabaseWrites(client?: BacletClient): void;
export declare function get(reference: DatabaseReference | Query): Promise<DataSnapshot>;
export declare function set(reference: DatabaseReference, value: unknown): Promise<WriteResult>;
export declare function push(reference: DatabaseReference, value: unknown): Promise<WriteResult>;
export declare function update(reference: DatabaseReference, value: RecordValue): Promise<WriteResult>;
export declare function remove(reference: DatabaseReference): Promise<void>;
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
    update(reference: DatabaseReference, value: RecordValue, options?: {
        ifVersion?: string;
    }): WriteBatch;
    remove(reference: DatabaseReference): WriteBatch;
    /** Sends the changes. Calling it again after an error is safe: they never happen twice. */
    commit(): Promise<BatchResult>;
}
/**
 * Collects up to 100 changes that happen together, or not at all. Give your own `requestId`, such as the
 * ID of the payment or the tap, and the same request happens once for 30 days, also after the app was
 * closed in between. A batch needs a connection: it never waits offline.
 */
export declare function writeBatch(database: Database, options?: {
    requestId?: string;
}): WriteBatch;
export declare function runTransaction(reference: DatabaseReference, updater: (current: unknown) => unknown): Promise<WriteResult>;
/**
 * Records that the signed-in user has seen a row, such as a chat, up to now. The time appears in
 * the row's `readBy` field for every participant. Needs a table with the participants rule.
 */
export declare function markRead(reference: DatabaseReference): Promise<void>;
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
/**
 * Shows who else is online and typing in a row, such as a chat. People count as online while
 * their app has any `onValue` or `onPresence` open.
 */
export declare function onPresence(reference: DatabaseReference, callback: (people: PresencePerson[]) => void, onError?: (error: unknown) => void): Presence;
export declare function onValue(reference: DatabaseReference | Query, callback: (snapshot: DataSnapshot) => void, onError?: (error: unknown) => void): () => void;
export {};
