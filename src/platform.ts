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
  addEventListener(name: string, handler: (event: { data: string }) => void): void;
  onerror: (() => void) | null;
  /** Called whenever anything arrives, also what only keeps the connection open. */
  onactivity?: () => void;
  close(): void;
}

/** Cuts a stream of text into its events. Give it each piece as it arrives. */
export function readEvents(handle: (name: string, data: string) => void): (text: string) => void {
  let buffer = "";
  return (text) => {
    buffer += text;
    const messages = buffer.split("\n\n");
    buffer = messages.pop() ?? "";
    for (const message of messages) {
      let name = "message";
      const data: string[] = [];
      for (const line of message.split("\n")) {
        if (line.startsWith("event:")) name = line.slice(6).trim();
        if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
      if (data.length) handle(name, data.join("\n"));
    }
  };
}

export function isReactNative(): boolean {
  return typeof navigator !== "undefined" && navigator.product === "ReactNative";
}

// React Native's own URL classes are incomplete, so the SDK reads and writes queries itself.
export function encodeQuery(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
}

export function decodeQuery(query: string): Record<string, string> {
  const params: Record<string, string> = {};
  for (const pair of query.split("&")) {
    if (!pair) continue;
    const [key, ...value] = pair.split("=").map((part) => {
      const text = part.replace(/\+/g, " ");
      try {
        return decodeURIComponent(text);
      } catch {
        return text;
      }
    });
    params[key] ??= value.join("=");
  }
  return params;
}

export function base64URL(bytes: Uint8Array): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let text = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const group = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const count = Math.min(bytes.length - i, 3) + 1;
    for (let j = 0; j < count; j += 1) text += alphabet[(group >> (18 - 6 * j)) & 63];
  }
  return text;
}

const primes = (count: number): number[] => {
  const found: number[] = [];
  for (let n = 2; found.length < count; n += 1) if (found.every((prime) => n % prime)) found.push(n);
  return found;
};
const fraction = (value: number): number => ((value - Math.floor(value)) * 2 ** 32) | 0;

/** SHA-256 of ASCII text, for platforms without crypto.subtle: React Native and plain http pages. */
export function sha256(text: string): Uint8Array {
  const constants = primes(64);
  const k = constants.map((prime) => fraction(Math.cbrt(prime)));
  const hash = constants.slice(0, 8).map((prime) => fraction(Math.sqrt(prime)));
  const size = ((text.length + 72) >> 6) << 6;
  const bytes = new Uint8Array(size);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
  bytes[text.length] = 0x80;
  const view = new DataView(bytes.buffer);
  view.setUint32(size - 4, text.length * 8);
  const rotate = (value: number, by: number) => (value >>> by) | (value << (32 - by));
  const w = new Int32Array(64);
  for (let block = 0; block < size; block += 64) {
    for (let i = 0; i < 64; i += 1) {
      if (i < 16) {
        w[i] = view.getInt32(block + i * 4);
        continue;
      }
      const a = w[i - 15];
      const b = w[i - 2];
      w[i] = (w[i - 16] + (rotate(a, 7) ^ rotate(a, 18) ^ (a >>> 3)) + w[i - 7] + (rotate(b, 17) ^ rotate(b, 19) ^ (b >>> 10))) | 0;
    }
    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i += 1) {
      const first = (h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + k[i] + w[i]) | 0;
      const second = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, (d + first) | 0, c, b, a, (first + second) | 0];
    }
    [a, b, c, d, e, f, g, h].forEach((value, i) => {
      hash[i] = (hash[i] + value) | 0;
    });
  }
  const out = new DataView(new ArrayBuffer(32));
  hash.forEach((value, i) => out.setInt32(i * 4, value));
  return new Uint8Array(out.buffer);
}
