export interface BacletTokens {
    access_token: string;
    refresh_token: string;
    expires_in: number;
    token_type: string;
}
export interface BacletUser {
    id: string;
    email?: string;
    phone?: string;
    display_name: string;
    avatar_url?: string;
    email_verified_at?: string;
    phone_verified_at?: string;
    status: string;
    prefs: string;
    last_active_at?: string;
    created_at: string;
    updated_at: string;
}
export interface BacletSession {
    user: BacletUser;
    tokens: BacletTokens;
}
export interface AuthStatus {
    installed: boolean;
    enabled: boolean;
    setup_complete: boolean;
    version: number;
    installed_at?: string;
    last_error?: string;
}
export interface AuthCapabilities {
    providers: string[];
    publishable_key: string;
    status: AuthStatus;
}
export interface StorageLike {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}
export interface BacletConfig {
    apiUrl: string;
    publishableKey: string;
    secretKey?: string;
}
export interface BacletClientOptions extends BacletConfig {
    storage?: StorageLike | null;
    autoRefresh?: boolean;
    fetch?: typeof fetch;
}
export interface SignUpInput {
    fullName: string;
    email: string;
    password: string;
}
export interface SignInInput {
    email: string;
    password: string;
}
export interface GoogleSignInOptions {
    redirectTo?: string;
    redirect?: boolean;
}
export type AuthStateListener = (session: BacletSession | null) => void;
type MessageResponse = {
    message: string;
};
export interface BacletAuth {
    capabilities(): Promise<AuthCapabilities>;
    signUp(input: SignUpInput): Promise<BacletSession>;
    signIn(input: SignInInput): Promise<BacletSession>;
    signInAnonymously(): Promise<BacletSession>;
    getGoogleAuthorizationURL(options?: GoogleSignInOptions): Promise<string>;
    signInWithGoogle(options?: GoogleSignInOptions): Promise<string>;
    handleOAuthRedirect(): Promise<BacletSession | null>;
    verifyEmail(token: string): Promise<{
        message: string;
    }>;
    resendVerification(email: string): Promise<{
        message: string;
    }>;
    forgotPassword(email: string): Promise<{
        message: string;
    }>;
    resetPassword(token: string, password: string): Promise<{
        message: string;
    }>;
    getSession(): Promise<BacletSession | null>;
    refreshSession(refreshToken?: string): Promise<BacletSession>;
    getUser(): Promise<BacletUser | null>;
    getUserByToken(accessToken: string): Promise<BacletUser>;
    signOut(): Promise<void>;
    signOutWithTokens(accessToken: string, refreshToken?: string): Promise<{
        message: string;
    }>;
    onAuthStateChanged(listener: AuthStateListener): () => void;
}
export declare class BacletError extends Error {
    readonly status: number;
    readonly details: unknown;
    constructor(message: string, status: number, details?: unknown);
}
export declare class BacletClient {
    readonly apiUrl: string;
    readonly publishableKey: string;
    readonly secretKey?: string;
    readonly projectID: string;
    private readonly storage;
    private readonly fetchImpl;
    private readonly autoRefresh;
    private readonly tokensKey;
    private readonly userKey;
    private readonly listeners;
    private readonly authService;
    constructor(options: BacletClientOptions);
    get auth(): BacletAuth;
    private createAuthService;
    capabilities(): Promise<AuthCapabilities>;
    signUp(input: SignUpInput): Promise<BacletSession>;
    signIn(input: SignInInput): Promise<BacletSession>;
    signInAnonymously(): Promise<BacletSession>;
    getGoogleAuthorizationURL(options?: GoogleSignInOptions): Promise<string>;
    signInWithGoogle(options?: GoogleSignInOptions): Promise<string>;
    handleOAuthRedirect(): Promise<BacletSession | null>;
    verifyEmail(token: string): Promise<MessageResponse>;
    resendVerification(email: string): Promise<MessageResponse>;
    forgotPassword(email: string): Promise<MessageResponse>;
    resetPassword(token: string, password: string): Promise<MessageResponse>;
    getSession(): Promise<BacletSession | null>;
    refreshSession(refreshToken?: string): Promise<BacletSession>;
    getUser(): Promise<BacletUser | null>;
    getUserByToken(accessToken: string): Promise<BacletUser>;
    signOutWithTokens(accessToken: string, refreshToken?: string): Promise<MessageResponse>;
    signOut(): Promise<void>;
    onAuthStateChanged(listener: AuthStateListener): () => void;
    private authPath;
    private currentUser;
    private request;
    private throwResponseError;
    private readTokens;
    private writeSession;
    private applySession;
    private clearSession;
    private emit;
    private tokensFromParams;
    private clearLocationFragment;
}
export declare function initializeBaclet(config: BacletConfig, name?: string): BacletClient;
export declare function getBaclet(name?: string): BacletClient;
export declare function getAuth(client?: BacletClient): BacletAuth;
export declare function createBacletClient(options: BacletClientOptions): BacletClient;
export declare const Baclet: typeof BacletClient;
export default BacletClient;
