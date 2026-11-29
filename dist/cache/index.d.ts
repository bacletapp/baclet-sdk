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
}
export declare function enableDatabasePersistence(storage?: DatabaseCacheStorage | null): () => void;
export declare function getCachedSnapshot<T>(key: string): T | undefined;
export declare function setCachedSnapshot<T>(key: string, value: T): void;
export declare function enqueuePendingWrite(write: PendingDatabaseWrite): void;
export declare function listPendingWrites(clientKey?: string): PendingDatabaseWrite[];
export declare function removePendingWrite(id: string): void;
export declare function clearDatabaseCache(): void;
