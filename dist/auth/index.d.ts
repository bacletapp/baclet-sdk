import type { AuthCapabilities, AuthStateListener, BacletAuth, BacletClient, BacletSession, BacletUser, GoogleSignInOptions, OAuthProvider, ProfileInput, OAuthSignInOptions } from "../index.js";
export type Auth = BacletAuth;
export declare function getAuth(client?: BacletClient): Auth;
export declare function signInWithEmailAndPassword(auth: Auth, email: string, password: string): Promise<BacletSession>;
export declare function createUserWithEmailAndPassword(auth: Auth, email: string, password: string, fullName?: string): Promise<BacletSession>;
export declare function signInAnonymously(auth: Auth): Promise<BacletSession>;
export declare function getGoogleAuthorizationURL(auth: Auth, options?: GoogleSignInOptions): Promise<string>;
export declare function signInWithGoogle(auth: Auth, options?: GoogleSignInOptions): Promise<string>;
/** Signs in with Google, Apple, Facebook, GitHub, Microsoft, X, Yahoo or your own OpenID provider. */
export declare function signInWithProvider(auth: Auth, provider: OAuthProvider, options?: OAuthSignInOptions): Promise<string>;
export declare function getAuthorizationURL(auth: Auth, provider: OAuthProvider, options?: OAuthSignInOptions): Promise<string>;
export declare function handleOAuthRedirect(auth: Auth, url?: string): Promise<BacletSession | null>;
export declare function sendPhoneCode(auth: Auth, phone: string): Promise<void>;
export declare function signInWithPhone(auth: Auth, phone: string, code: string): Promise<BacletSession>;
/** Changes the signed-in person's name or picture. */
export declare function updateProfile(auth: Auth, input: ProfileInput): Promise<BacletUser>;
/** Changes the password. The person's other devices are signed out. */
export declare function changePassword(auth: Auth, currentPassword: string, newPassword: string): Promise<void>;
/** Deletes the signed-in person's account. Remove their rows and files first, because those stay. */
export declare function deleteAccount(auth: Auth, password?: string): Promise<void>;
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
