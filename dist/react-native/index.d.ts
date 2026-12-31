import type { BacletClient, BacletConfig } from "../index.js";
import { type EventStream, type OwnBytes } from "../platform.js";
/** AsyncStorage from `@react-native-async-storage/async-storage`, or anything shaped like it. */
export interface AsyncStorageLike {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<unknown>;
    removeItem(key: string): Promise<unknown>;
}
export interface ReactNativeConfig extends Omit<BacletConfig, "secretKey"> {
    /** Keeps people signed in after the app restarts. Pass AsyncStorage. */
    storage: AsyncStorageLike;
    /**
     * Secure random numbers. Pass everything from `expo-crypto`, or anything with a `getRandomValues` that
     * fills the array and returns it, such as `globalThis.crypto`. No cast is needed.
     */
    crypto: {
        getRandomValues(array: OwnBytes): Uint8Array;
    };
    /** Shows Google's and other providers' sign-in pages. Pass everything from `expo-web-browser`. */
    browser?: {
        openAuthSessionAsync(url: string, redirectUrl?: string | null): Promise<{
            type: string;
            url?: string;
        }>;
    };
}
/**
 * Connects a React Native app to Baclet. The client then works with every other part of the SDK:
 * `@baclet/sdk/auth`, `/database`, `/storage` and `/functions`.
 */
export declare function initializeBaclet(config: ReactNativeConfig, name?: string): BacletClient;
/** Server-sent events over XMLHttpRequest, because React Native has no EventSource. */
export declare function openStream(url: string, headers: Record<string, string>, body?: string): EventStream;
