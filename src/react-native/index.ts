import { initializeBaclet as initialize } from "../index.js";
import type { BacletClient, BacletClientOptions, BacletConfig, StorageLike } from "../index.js";
import { projectIDFromPublishableKey } from "../index.js";
import type { BacletPlatform, EventStream, OwnBytes } from "../platform.js";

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
  crypto: { getRandomValues(array: OwnBytes): Uint8Array };
  /** Shows Google's and other providers' sign-in pages. Pass everything from `expo-web-browser`. */
  browser?: {
    openAuthSessionAsync(url: string, redirectUrl?: string | null): Promise<{ type: string; url?: string }>;
  };
}

/**
 * Connects a React Native app to Baclet. The client then works with every other part of the SDK:
 * `@baclet/sdk/auth`, `/database`, `/storage` and `/functions`.
 */
export function initializeBaclet(config: ReactNativeConfig, name?: string): BacletClient {
  const { storage, crypto, browser, ...rest } = config;
  // The same code can run as a website through react-native-web. A browser needs none of this.
  if (typeof document !== "undefined") return initialize(rest, name);

  const saved = createSavedStorage(storage, projectIDFromPublishableKey(config.publishableKey));
  const platform: BacletPlatform = {
    ready: saved.ready,
    getRandomValues: (array) => {
      // The built-in function works only on its own object, also when it was passed without it.
      const builtIn = globalThis.crypto;
      return (crypto.getRandomValues === builtIn?.getRandomValues ? builtIn : crypto).getRandomValues(array);
    },
    openStream,
    openSignIn: browser && (async (url, redirectTo) => {
      const result = await browser.openAuthSessionAsync(url, redirectTo);
      return result.type === "success" && result.url ? result.url : null;
    }),
  };
  const options: BacletClientOptions = { ...rest, storage: saved.storage, platform };
  return initialize(options, name);
}

/** The client reads storage at once, so its few values are loaded first and then kept in memory. */
function createSavedStorage(storage: AsyncStorageLike, projectID: string): { storage: StorageLike; ready: Promise<void> } {
  const values = new Map<string, string>();
  let writes: Promise<unknown> = Promise.resolve();
  // In order, so an old value never lands after a new one.
  const write = (work: () => Promise<unknown>) => {
    writes = writes.then(work).catch(() => {});
  };
  const load = async (key: string) => {
    const value = await storage.getItem(key).catch(() => storage.getItem(key));
    if (value !== null && !values.has(key)) values.set(key, value);
  };
  const keys = ["tokens", "user", "expires_at", "oauth_verifier", "push_token", "push_opened"].map((key) => `baclet:${projectID}:${key}`);
  return {
    ready: Promise.all(keys.map(load)).then(() => {}, () => {}),
    storage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
        write(() => storage.setItem(key, value));
      },
      removeItem: (key) => {
        if (values.delete(key)) write(() => storage.removeItem(key));
      },
    },
  };
}

/** The server sends something at least every 30 seconds, so a longer silence is a dead connection. */
const SILENCE_MS = 45_000;
/** React Native keeps everything a request received, so a long stream is started again. */
const MAX_LENGTH = 2_000_000;

/** Server-sent events over XMLHttpRequest, because React Native has no EventSource. */
export function openStream(url: string, headers: Record<string, string>): EventStream {
  const handlers = new Map<string, (event: { data: string }) => void>();
  const request = new XMLHttpRequest();
  let closed = false;
  let read = 0;
  let buffer = "";
  let silence: ReturnType<typeof setTimeout> | undefined;

  const stream: EventStream = {
    onerror: null,
    addEventListener: (name, handler) => {
      handlers.set(name, handler);
    },
    close: () => {
      if (closed) return;
      closed = true;
      clearTimeout(silence);
      request.abort();
    },
  };
  const fail = () => {
    if (closed) return;
    stream.close();
    stream.onerror?.();
  };
  const listen = () => {
    clearTimeout(silence);
    silence = setTimeout(fail, SILENCE_MS);
  };
  const receive = () => {
    if (closed || request.status !== 200) return;
    const text = request.responseText;
    if (text.length === read) return;
    listen();
    buffer += text.slice(read);
    read = text.length;
    const messages = buffer.split("\n\n");
    buffer = messages.pop() ?? "";
    for (const message of messages) {
      let name = "message";
      const data: string[] = [];
      for (const line of message.split("\n")) {
        if (line.startsWith("event:")) name = line.slice(6).trim();
        if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
      if (data.length && !closed) handlers.get(name)?.({ data: data.join("\n") });
    }
    if (read > MAX_LENGTH) fail();
  };

  request.open("GET", url);
  for (const [name, value] of Object.entries({ ...headers, Accept: "text/event-stream", "Cache-Control": "no-cache" })) {
    request.setRequestHeader(name, value);
  }
  // Both are set before send(), which is how React Native decides to report progress at all.
  request.onprogress = receive;
  request.onreadystatechange = () => {
    if (request.readyState === 3) receive();
    if (request.readyState === 4) {
      receive();
      fail();
    }
  };
  request.onerror = fail;
  listen();
  request.send();
  return stream;
}
