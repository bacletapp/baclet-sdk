import { getBaclet } from "../index.js";
import type {
  AuthCapabilities,
  AuthStateListener,
  BacletAuth,
  BacletClient,
  BacletSession,
  BacletUser,
  GoogleSignInOptions,
  OAuthProvider,
  ProfileInput,
  OAuthSignInOptions,
} from "../index.js";

export type Auth = BacletAuth;

export function getAuth(client: BacletClient = getBaclet()): Auth {
  return client.auth;
}

export function signInWithEmailAndPassword(
  auth: Auth,
  email: string,
  password: string,
): Promise<BacletSession> {
  return auth.signIn({ email, password });
}

export function createUserWithEmailAndPassword(
  auth: Auth,
  email: string,
  password: string,
  fullName = email.split("@")[0] || "Customer",
): Promise<BacletSession> {
  return auth.signUp({ email, password, fullName });
}

export function signInAnonymously(auth: Auth): Promise<BacletSession> {
  return auth.signInAnonymously();
}

export function getGoogleAuthorizationURL(
  auth: Auth,
  options: GoogleSignInOptions = {},
): Promise<string> {
  return auth.getGoogleAuthorizationURL(options);
}

export function signInWithGoogle(
  auth: Auth,
  options: GoogleSignInOptions = {},
): Promise<string> {
  return auth.signInWithGoogle(options);
}

/** Signs in with Google, Apple, Facebook, GitHub, Microsoft, X, Yahoo or your own OpenID provider. */
export function signInWithProvider(
  auth: Auth,
  provider: OAuthProvider,
  options: OAuthSignInOptions = {},
): Promise<string> {
  return auth.signInWithProvider(provider, options);
}

export function getAuthorizationURL(
  auth: Auth,
  provider: OAuthProvider,
  options: OAuthSignInOptions = {},
): Promise<string> {
  return auth.getAuthorizationURL(provider, options);
}

export function handleOAuthRedirect(auth: Auth, url?: string): Promise<BacletSession | null> {
  return auth.handleOAuthRedirect(url);
}

export function sendPhoneCode(auth: Auth, phone: string): Promise<void> {
  return auth.sendPhoneCode(phone);
}

export function signInWithPhone(auth: Auth, phone: string, code: string): Promise<BacletSession> {
  return auth.signInWithPhone(phone, code);
}

/** Changes the signed-in person's name or picture. */
export function updateProfile(auth: Auth, input: ProfileInput): Promise<BacletUser> {
  return auth.updateProfile(input);
}

/** Changes the password. The person's other devices are signed out. */
export function changePassword(auth: Auth, currentPassword: string, newPassword: string): Promise<void> {
  return auth.changePassword(currentPassword, newPassword);
}

/** Deletes the signed-in person's account. Remove their rows and files first, because those stay. */
export function deleteAccount(auth: Auth, password?: string): Promise<void> {
  return auth.deleteAccount(password);
}

export function signOut(auth: Auth): Promise<void> {
  return auth.signOut();
}

export function onAuthStateChanged(
  auth: Auth,
  listener: AuthStateListener,
): () => void {
  return auth.onAuthStateChanged(listener);
}

export function capabilities(auth: Auth): Promise<AuthCapabilities> {
  return auth.capabilities();
}

export function verifyEmail(auth: Auth, token: string): Promise<{ message: string }> {
  return auth.verifyEmail(token);
}

export function resendVerification(auth: Auth, email: string): Promise<{ message: string }> {
  return auth.resendVerification(email);
}

export function forgotPassword(auth: Auth, email: string): Promise<{ message: string }> {
  return auth.forgotPassword(email);
}

export function resetPassword(
  auth: Auth,
  token: string,
  password: string,
): Promise<{ message: string }> {
  return auth.resetPassword(token, password);
}

export function signOutWithTokens(
  auth: Auth,
  accessToken: string,
  refreshToken?: string,
): Promise<{ message: string }> {
  return auth.signOutWithTokens(accessToken, refreshToken);
}

export async function getCurrentUser(auth: Auth): Promise<BacletUser | null> {
  const session = await auth.getSession();
  return session?.user ?? null;
}

export async function getIdToken(auth: Auth): Promise<string | null> {
  const session = await auth.getSession();
  return session?.tokens.access_token ?? null;
}
