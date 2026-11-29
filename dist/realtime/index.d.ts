export interface SubscribeSnapshotOptions<T> {
    apiUrl: string;
    projectID: string;
    publishableKey: string;
    path: string;
    params?: Record<string, string>;
    getToken?: () => Promise<string | null>;
    onSnapshot: (value: T) => void;
    onError?: (error: unknown) => void;
    fetchSnapshot: () => Promise<T>;
    pollIntervalMs?: number;
}
export declare function subscribeSnapshot<T>(options: SubscribeSnapshotOptions<T>): () => void;
