export interface DatabaseCacheStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}
export interface PendingDatabaseWrite {
    id: string;
    clientKey: string;
    method: "POST" | "PATCH" | "DELETE";
    path: string;
    body?: unknown;
    createdAt: number;
    /** Set when the server refused the write. It is kept until the app retries or discards it. */
    rejected?: {
        status: number;
        message: string;
    };
}
export declare function enableDatabasePersistence(storage?: DatabaseCacheStorage | null): () => void;
export declare function getCachedSnapshot<T>(key: string): T | undefined;
export declare function setCachedSnapshot<T>(key: string, value: T): void;
export declare function enqueuePendingWrite(write: PendingDatabaseWrite): void;
/** Writes that wait for a connection. */
export declare function listPendingWrites(clientKey?: string): PendingDatabaseWrite[];
/** Writes that the server refused. */
export declare function listRejectedWrites(clientKey: string): PendingDatabaseWrite[];
/** Replaces a write, in its place in the queue. */
export declare function replacePendingWrite(write: PendingDatabaseWrite): void;
export declare function removePendingWrite(id: string): void;
export declare function clearDatabaseCache(): void;
