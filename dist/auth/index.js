import { getBaclet } from "../index.js";
export function getAuth(client = getBaclet()) {
    return client.auth;
}
export function signInWithEmailAndPassword(auth, email, password) {
    return auth.signIn({ email, password });
}
export function createUserWithEmailAndPassword(auth, email, password, fullName = email.split("@")[0] || "Customer") {
    return auth.signUp({ email, password, fullName });
}
export function signInAnonymously(auth) {
    return auth.signInAnonymously();
}
export function signOut(auth) {
    return auth.signOut();
}
export function onAuthStateChanged(auth, listener) {
    return auth.onAuthStateChanged(listener);
}
export async function getCurrentUser(auth) {
    const session = await auth.getSession();
    return session?.user ?? null;
}
export async function getIdToken(auth) {
    const session = await auth.getSession();
    return session?.tokens.access_token ?? null;
}
