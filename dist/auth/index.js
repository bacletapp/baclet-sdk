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
export function getGoogleAuthorizationURL(auth, options = {}) {
    return auth.getGoogleAuthorizationURL(options);
}
export function signInWithGoogle(auth, options = {}) {
    return auth.signInWithGoogle(options);
}
export function handleOAuthRedirect(auth) {
    return auth.handleOAuthRedirect();
}
export function signOut(auth) {
    return auth.signOut();
}
export function onAuthStateChanged(auth, listener) {
    return auth.onAuthStateChanged(listener);
}
export function capabilities(auth) {
    return auth.capabilities();
}
export function verifyEmail(auth, token) {
    return auth.verifyEmail(token);
}
export function resendVerification(auth, email) {
    return auth.resendVerification(email);
}
export function forgotPassword(auth, email) {
    return auth.forgotPassword(email);
}
export function resetPassword(auth, token, password) {
    return auth.resetPassword(token, password);
}
export function signOutWithTokens(auth, accessToken, refreshToken) {
    return auth.signOutWithTokens(accessToken, refreshToken);
}
export async function getCurrentUser(auth) {
    const session = await auth.getSession();
    return session?.user ?? null;
}
export async function getIdToken(auth) {
    const session = await auth.getSession();
    return session?.tokens.access_token ?? null;
}
