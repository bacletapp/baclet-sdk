import { BacletError } from "../index.js";
import type { BacletClient } from "../index.js";
import { type EventStream } from "../platform.js";
type Row = Record<string, unknown>;
/** A list, a row or a room that somebody follows. */
export interface Followed {
    kind: "rows" | "presence";
    path: string;
    params?: Record<string, string>;
}
export interface Follower {
    /** Gets everything there is, each time that something changed. */
    onData: (data: Row[]) => void;
    onError: (error: BacletError) => void;
    /** Asks for the data once. Used while there is no connection. */
    poll: () => Promise<void>;
}
/** Follows something through the app's shared connection until the returned function is called. */
export declare function follow(client: BacletClient, what: Followed, follower: Follower): () => void;
/** Server-sent events over fetch, which can send headers and a body. EventSource can do neither. */
export declare function openFetchStream(send: typeof fetch): (url: string, headers: Record<string, string>, body?: string) => EventStream;
export {};
