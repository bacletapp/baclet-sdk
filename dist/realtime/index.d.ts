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
    /** Skip the event stream, which cannot carry a secret key safely. */
    pollOnly?: boolean;
    /** Turn a streamed message into a snapshot. By default the message is the snapshot. */
    parse?: (message: unknown) => T | Promise<T>;
}
/**
 * Streams changes, and polls only while the stream is down. The stream ends whenever an access
 * token expires, so reconnecting with a fresh token is routine, not an error.
 */
export declare function subscribeSnapshot<T>(options: SubscribeSnapshotOptions<T>): () => void;
