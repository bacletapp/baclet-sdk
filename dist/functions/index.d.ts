import type { BacletClient } from "../index.js";
export interface Functions {
    readonly client: BacletClient;
}
export interface CallableResult<T> {
    data: T;
}
export declare function getFunctions(client?: BacletClient): Functions;
/** Returns a function that runs your backend function by name, as the signed-in user. */
export declare function httpsCallable<Input = unknown, Output = unknown>(functions: Functions, name: string): (data?: Input) => Promise<CallableResult<Output>>;
