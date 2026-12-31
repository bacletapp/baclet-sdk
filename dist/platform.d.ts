/**
 * Bytes in memory that nobody shares, which is what `new Uint8Array(32)` gives. Since TypeScript 5.7 that is
 * a type of its own, and some random number functions take nothing else. Written this way, because older
 * versions can't read `Uint8Array<ArrayBuffer>`.
 */
export type OwnBytes = ReturnType<Uint8Array["slice"]>;
/** What the SDK needs from a platform that is not a browser, such as React Native. */
export interface BacletPlatform {
    /** Resolves once saved values can be read from storage. */
    ready?: Promise<void>;
    /** Fills the array with secure random bytes. */
    getRandomValues?: (array: OwnBytes) => Uint8Array;
    /** Opens a stream of server events. Its headers carry the keys, which keeps them out of URLs. */
    openStream?: (url: string, headers: Record<string, string>, body?: string) => EventStream;
    /** Shows the provider's page and returns the address it ends at, or null if the person closed it. */
    openSignIn?: (url: string, redirectTo: string) => Promise<string | null>;
}
/** The part of EventSource that the SDK uses. */
export interface EventStream {
    addEventListener(name: string, handler: (event: {
        data: string;
    }) => void): void;
    onerror: (() => void) | null;
    /** Called whenever anything arrives, also what only keeps the connection open. */
    onactivity?: () => void;
    close(): void;
}
/** Cuts a stream of text into its events. Give it each piece as it arrives. */
export declare function readEvents(handle: (name: string, data: string) => void): (text: string) => void;
export declare function isReactNative(): boolean;
export declare function encodeQuery(params: Record<string, string>): string;
export declare function decodeQuery(query: string): Record<string, string>;
export declare function base64URL(bytes: Uint8Array): string;
/** SHA-256 of ASCII text, for platforms without crypto.subtle: React Native and plain http pages. */
export declare function sha256(text: string): Uint8Array;
