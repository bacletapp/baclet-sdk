import { getBaclet } from "../index.js";
import type { BacletClient } from "../index.js";

export interface Functions {
  readonly client: BacletClient;
}

export interface CallableResult<T> {
  data: T;
}

export function getFunctions(client: BacletClient = getBaclet()): Functions {
  return { client };
}

/** Returns a function that runs your backend function by name, as the signed-in user. */
export function httpsCallable<Input = unknown, Output = unknown>(
  functions: Functions,
  name: string,
): (data?: Input) => Promise<CallableResult<Output>> {
  return async (data) => ({ data: await functions.client.callFunction<Output>(name, data) });
}
