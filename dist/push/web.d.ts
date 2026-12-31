import type { BacletClient } from "../index.js";
import type { EnablePushOptions, EnablePushResult } from "./index.js";
/** The same as on a phone, with the browser's own push service. */
export declare function enableWebPush(client: BacletClient, options: EnablePushOptions, unsupported: (reason: string) => EnablePushResult): Promise<EnablePushResult>;
