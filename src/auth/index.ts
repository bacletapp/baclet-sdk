import { getBaclet } from "../index.js";
import type {
  AuthStateListener,
  BacletAuth,
  BacletClient,
  BacletSession,
  BacletUser,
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

export function signOut(auth: Auth): Promise<void> {
  return auth.signOut();
}

export function onAuthStateChanged(
  auth: Auth,
  listener: AuthStateListener,
): () => void {
  return auth.onAuthStateChanged(listener);
}

export async function getCurrentUser(auth: Auth): Promise<BacletUser | null> {
  const session = await auth.getSession();
  return session?.user ?? null;
}

export async function getIdToken(auth: Auth): Promise<string | null> {
  const session = await auth.getSession();
  return session?.tokens.access_token ?? null;
}
