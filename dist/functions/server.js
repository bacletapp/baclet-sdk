export const SIGNATURE_HEADER = "x-baclet-signature";
const MAX_AGE_SECONDS = 300;
/** Throw this to send the caller a message and a 4xx status. Other errors stay private. */
export class FunctionError extends Error {
    status;
    constructor(message, status = 400) {
        super(message);
        this.name = "FunctionError";
        this.status = status >= 400 && status < 500 ? status : 400;
    }
}
async function webCrypto() {
    if (globalThis.crypto?.subtle)
        return globalThis.crypto;
    const node = "node:crypto";
    return (await import(node)).webcrypto;
}
function fromHex(value) {
    if (!/^[0-9a-f]{64}$/.test(value))
        return null;
    return Uint8Array.from(value.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}
/** Checks that a request really came from Baclet and is less than five minutes old. */
export async function verifySignature({ body, signature, secret }) {
    const parts = /^t=(\d+),v1=([0-9a-f]+)$/.exec(signature ?? "");
    const expected = parts && fromHex(parts[2]);
    if (!parts || !expected || !secret)
        return false;
    if (Math.abs(Date.now() / 1000 - Number(parts[1])) > MAX_AGE_SECONDS)
        return false;
    const { subtle } = await webCrypto();
    const encoder = new TextEncoder();
    const key = await subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    return subtle.verify("HMAC", key, expected, encoder.encode(`${parts[1]}.${body}`));
}
/** Runs a handler for a raw request. Use it with Express, Lambda or any other server. */
export async function handleFunction(request, handler) {
    if (!(await verifySignature(request))) {
        return { status: 401, body: JSON.stringify({ error: "Invalid signature" }) };
    }
    try {
        const { data, context } = JSON.parse(request.body);
        return { status: 200, body: JSON.stringify((await handler(data, context)) ?? null) };
    }
    catch (error) {
        if (error instanceof FunctionError) {
            return { status: error.status, body: JSON.stringify({ error: error.message }) };
        }
        console.error(error);
        return { status: 500, body: JSON.stringify({ error: "Internal error" }) };
    }
}
/** Builds a handler for Next.js, Cloudflare Workers, Bun, Deno and other fetch-style servers. */
export function createFunction(secret, handler) {
    return async (request) => {
        if (!secret)
            throw new Error("Set the function's signing secret from the Baclet dashboard.");
        const result = await handleFunction({ body: await request.text(), signature: request.headers.get(SIGNATURE_HEADER), secret }, handler);
        return new Response(result.body, {
            status: result.status,
            headers: { "Content-Type": "application/json" },
        });
    };
}
