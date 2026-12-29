/** The verified user who called, or null when nobody was signed in. */
export interface FunctionUser {
    id: string;
    email?: string;
    emailVerified: boolean;
    phone?: string;
    displayName: string;
    anonymous: boolean;
}
export interface FunctionContext {
    function: string;
    projectId: string;
    requestId: string;
    /** True when your own server called with the secret key. */
    server: boolean;
    user: FunctionUser | null;
}
export type FunctionHandler<Input = unknown, Output = unknown> = (data: Input, context: FunctionContext) => Output | Promise<Output>;
export interface FunctionRequest {
    /** The raw request body, exactly as received. */
    body: string;
    /** The `x-baclet-signature` header. */
    signature: string | null | undefined;
    /** The function's signing secret from the dashboard. */
    secret: string;
}
export declare const SIGNATURE_HEADER = "x-baclet-signature";
/** Throw this to send the caller a message and a 4xx status. Other errors stay private. */
export declare class FunctionError extends Error {
    readonly status: number;
    constructor(message: string, status?: number);
}
/** Checks that a request really came from Baclet and is less than five minutes old. */
export declare function verifySignature({ body, signature, secret }: FunctionRequest): Promise<boolean>;
/** Runs a handler for a raw request. Use it with Express, Lambda or any other server. */
export declare function handleFunction<Input, Output>(request: FunctionRequest, handler: FunctionHandler<Input, Output>): Promise<{
    status: number;
    body: string;
}>;
/** Builds a handler for Next.js, Cloudflare Workers, Bun, Deno and other fetch-style servers. */
export declare function createFunction<Input = unknown, Output = unknown>(secret: string | undefined, handler: FunctionHandler<Input, Output>): (request: Request) => Promise<Response>;
