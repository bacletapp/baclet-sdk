import { getBaclet } from "../index.js";
export function getFunctions(client = getBaclet()) {
    return { client };
}
/** Returns a function that runs your backend function by name, as the signed-in user. */
export function httpsCallable(functions, name) {
    return async (data) => ({ data: await functions.client.callFunction(name, data) });
}
