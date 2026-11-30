import type { AuthCapabilities, AuthStateListener, BacletAuth, BacletClient, BacletSession, BacletUser, GoogleSignInOptions } from "../index.js";
export type Auth = BacletAuth;
export declare function getAuth(client?: BacletClient): Auth;
export declare function signInWithEmailAndPassword(auth: Auth, email: string, password: string): Promise<BacletSession>;
export declare function createUserWithEmailAndPassword(auth: Auth, email: string, password: string, fullName?: string): Promise<BacletSession>;
export declare function signInAnonymously(auth: Auth): Promise<BacletSession>;
export declare function getGoogleAuthorizationURL(auth: Auth, options?: GoogleSignInOptions): Promise<string>;
export declare function signInWithGoogle(auth: Auth, options?: GoogleSignInOptions): Promise<string>;
export declare function handleOAuthRedirect(auth: Auth): Promise<BacletSession | null>;
export declare function signOut(auth: Auth): Promise<void>;
export declare function onAuthStateChanged(auth: Auth, listener: AuthStateListener): () => void;
export declare function capabilities(auth: Auth): Promise<AuthCapabilities>;
export declare function verifyEmail(auth: Auth, token: string): Promise<{
    message: string;
}>;
export declare function resendVerification(auth: Auth, email: string): Promise<{
    message: string;
}>;
export declare function forgotPassword(auth: Auth, email: string): Promise<{
    message: string;
}>;
export declare function resetPassword(auth: Auth, token: string, password: string): Promise<{
    message: string;
}>;
export declare function signOutWithTokens(auth: Auth, accessToken: string, refreshToken?: string): Promise<{
    message: string;
}>;
export declare function getCurrentUser(auth: Auth): Promise<BacletUser | null>;
export declare function getIdToken(auth: Auth): Promise<string | null>;
