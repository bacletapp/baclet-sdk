// Compiled by `npm test`, never run: what people may pass as `crypto`.
import { initializeBaclet, type ReactNativeConfig } from "@baclet/sdk/react-native";

type Crypto = ReactNativeConfig["crypto"];

// The function of expo-crypto.
declare const expo: {
  getRandomValues<T extends Int8Array | Int16Array | Int32Array | Uint8Array | Uint8ClampedArray | Uint16Array | Uint32Array>(typedArray: T): T;
  randomUUID(): string;
};
// The same where a library, or TypeScript 6 for the browser, refuses shared memory.
declare const strict: { getRandomValues<T extends Uint8Array<ArrayBuffer> | Uint32Array<ArrayBuffer>>(typedArray: T): T };

export const accepted: Crypto[] = [
  expo,
  { getRandomValues: expo.getRandomValues },
  strict,
  { getRandomValues: strict.getRandomValues },
  globalThis.crypto,
  { getRandomValues: globalThis.crypto.getRandomValues },
  // What callers had to write before, and other ways that worked.
  { getRandomValues: (array) => strict.getRandomValues(array as Uint8Array<ArrayBuffer>) },
  { getRandomValues: (array) => expo.getRandomValues(array) },
  { getRandomValues: (array) => array.map(() => 7) },
  { getRandomValues: (array: Uint8Array) => array },
  { getRandomValues(array: Uint8Array): Uint8Array { return array.fill(7); } },
  { getRandomValues: <T>(array: T): T => array },
];

initializeBaclet({ apiUrl: "", publishableKey: "", storage: {} as never, crypto: expo });
initializeBaclet({ apiUrl: "", publishableKey: "", storage: {} as never, crypto: { getRandomValues: strict.getRandomValues } });

// @ts-expect-error With a promise, sign-in would start before the bytes are random.
export const later: Crypto = { getRandomValues: async (array: Uint8Array) => array };
// @ts-expect-error Nothing comes back.
export const nothing: Crypto = { getRandomValues: () => {} };
