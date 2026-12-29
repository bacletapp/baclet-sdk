import { type EventStream } from "../platform.js";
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
    /** Turn a message that holds only changed rows into a snapshot. Asks the server for such messages. */
    parseChanges?: (message: unknown) => T | Promise<T>;
    /** The stream's path under the project, `database/events` by default. */
    endpoint?: string;
    /** Opens the stream where there is no EventSource, such as in React Native. */
    openStream?: (url: string, headers: Record<string, string>) => EventStream;
    /** The name of the stream's messages, `snapshot` by default. */
    event?: string;
}
/**
 * Streams changes, and polls only while the stream is down. The stream ends whenever an access
 * token expires, so reconnecting with a fresh token is routine, not an error.
 */
export declare function subscribeSnapshot<T>(options: SubscribeSnapshotOptions<T>): () => void;
