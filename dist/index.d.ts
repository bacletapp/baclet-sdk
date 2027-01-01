import { type BacletPlatform, type EventStream } from "./platform.js";
export type { BacletPlatform, EventStream } from "./platform.js";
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
    /** `admin` for the people who run the app. You choose them in the dashboard. */
    role?: "admin";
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
    storageBucket?: string;
    secretKey?: string;
}
export type ModelFieldType = "string" | "text" | "integer" | "decimal" | "boolean" | "uuid" | "timestamp" | "date" | "json" | "enum";
export interface ModelField {
    type: ModelFieldType;
    required?: boolean;
    default?: string | number | boolean | null | {
        expr: string;
    };
    unique?: boolean;
    index?: boolean;
    values?: readonly string[];
    precision?: number;
    scale?: number;
    reference?: {
        model: string;
        field?: string;
        onDelete?: "cascade" | "restrict" | "set null";
    };
    /** Who sets the field. `server`: only your server and admins. `create`: people, once, when they add the row. */
    writes?: Writes;
    /** Apps never get the field. Your server and admins do. */
    hidden?: boolean;
}
/**
 * Who may write. `people`: as the access rule says. `create`: people can add, and only your server and
 * admins can change it later. `server`: only your server and admins.
 */
export type Writes = "people" | "create" | "server";
export interface ModelDefinition<TName extends string = string, TFields extends Record<string, ModelField> = Record<string, ModelField>> {
    name: TName;
    fields: TFields;
    /** Who can reach the rows from an app. New tables are `private`. */
    access?: TableAccess;
    /** Narrows who adds and changes rows. Left out, a table keeps what it has. */
    writes?: Writes;
    /** Rows can be added, and nobody can change or delete them, not even your server. For records of money. A push never turns it off. */
    permanent?: boolean;
    /** With `access: "participants"`: the field that points at the row whose participants decide. */
    participantsFrom?: Extract<keyof TFields, string>;
}
export type TableAccess = "private" | "participants" | "members_read" | "public_read" | "open";
export interface BacletSchemaConfig {
    publishableKey: string;
    schema: {
        models: string | string[];
    };
    apiUrl?: string;
}
export type FieldValue<T extends ModelField> = T["type"] extends "string" | "text" | "uuid" ? string : T["type"] extends "integer" | "decimal" ? number : T["type"] extends "boolean" ? boolean : T["type"] extends "timestamp" | "date" ? string : T["type"] extends "json" ? unknown : T["type"] extends "enum" ? T["values"] extends readonly (infer V)[] ? V : string : never;
export type InferModel<T extends ModelDefinition> = {
    [K in keyof T["fields"]]: FieldValue<T["fields"][K]>;
};
export interface BacletClientOptions extends BacletConfig {
    storage?: StorageLike | null;
    autoRefresh?: boolean;
    fetch?: typeof fetch;
    /** Set by `@baclet/sdk/react-native`. */
    platform?: BacletPlatform;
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
export type OAuthProvider = "google" | "apple" | "facebook" | "github" | "microsoft" | "twitter" | "yahoo" | "oidc";
export interface OAuthSignInOptions {
    /** Must be one of the project's allowed redirect URLs. The first one is the default. */
    redirectTo?: string;
    /** Set to false to get the URL without opening it. */
    redirect?: boolean;
}
export type GoogleSignInOptions = OAuthSignInOptions;
export type AuthStateListener = (session: BacletSession | null) => void;
type MessageResponse = {
    message: string;
};
type RequestOptions = {
    method?: string;
    body?: unknown;
    accessToken?: string;
};
export interface StorageObject {
    key: string;
    size_bytes: number;
    content_type?: string;
    etag?: string;
    visibility: "public" | "private";
    owner_user_id?: string;
}
export interface StorageUploadResult extends StorageObject {
    upload_url: string;
    method: string;
    headers?: Record<string, string>;
    fields?: Record<string, string>;
    token: string;
    expires_at: string;
    bucket: string;
}
export interface StorageDownload {
    url: string;
    method: string;
    headers?: Record<string, string>;
    expires_at: string;
}
export interface StorageUploadInput {
    bucket?: string;
    key: string;
    file: Blob;
    fileName?: string;
    contentType?: string;
    visibility?: "public" | "private";
    sizeBytes?: number;
}
export interface StorageObjectInput {
    bucket?: string;
    key: string;
}
export interface StorageListInput {
    bucket?: string;
    prefix?: string;
    cursor?: string;
    limit?: number;
}
export interface StorageListPage {
    objects: StorageObject[];
    nextCursor?: string;
}
export interface StorageMutationInput {
    bucket?: string;
    from: string;
    to: string;
}
export interface BacletStorage {
    upload(input: StorageUploadInput): Promise<StorageObject>;
    download(input: StorageObjectInput & {
        expiresIn?: number;
    }): Promise<StorageDownload>;
    signedURL(input: StorageObjectInput & {
        expiresIn?: number;
    }): Promise<string>;
    info(input: StorageObjectInput): Promise<StorageObject>;
    list(input: StorageListInput): Promise<StorageObject[]>;
    listPage(input: StorageListInput): Promise<StorageListPage>;
    remove(input: StorageObjectInput): Promise<void>;
    copy(input: StorageMutationInput): Promise<StorageObject>;
    move(input: StorageMutationInput): Promise<StorageObject>;
}
export interface ProfileInput {
    displayName?: string;
    /** Pass null to remove it. */
    avatarURL?: string | null;
}
export interface BacletAuth {
    capabilities(): Promise<AuthCapabilities>;
    signUp(input: SignUpInput): Promise<BacletSession>;
    signIn(input: SignInInput): Promise<BacletSession>;
    signInAnonymously(): Promise<BacletSession>;
    getGoogleAuthorizationURL(options?: GoogleSignInOptions): Promise<string>;
    signInWithGoogle(options?: GoogleSignInOptions): Promise<string>;
    getAuthorizationURL(provider: OAuthProvider, options?: OAuthSignInOptions): Promise<string>;
    signInWithProvider(provider: OAuthProvider, options?: OAuthSignInOptions): Promise<string>;
    handleOAuthRedirect(url?: string): Promise<BacletSession | null>;
    sendPhoneCode(phone: string): Promise<void>;
    signInWithPhone(phone: string, code: string): Promise<BacletSession>;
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
    updateProfile(input: ProfileInput): Promise<BacletUser>;
    changePassword(currentPassword: string, newPassword: string): Promise<void>;
    deleteAccount(password?: string): Promise<void>;
    signOut(): Promise<void>;
    signOutWithTokens(accessToken: string, refreshToken?: string): Promise<{
        message: string;
    }>;
    onAuthStateChanged(listener: AuthStateListener): () => void;
}
export declare function projectIDFromPublishableKey(publishableKey: string): string;
export declare class BacletError extends Error {
    readonly status: number;
    readonly details: unknown;
    constructor(message: string, status: number, details?: unknown);
}
/** The phone's push token, and the last notification that was tapped. */
export type SavedValue = "push_token" | "push_opened";
export declare class BacletClient {
    readonly apiUrl: string;
    readonly publishableKey: string;
    readonly storageBucket?: string;
    readonly secretKey?: string;
    readonly projectID: string;
    readonly platform?: BacletPlatform;
    /** Opens a stream of server events. */
    readonly openStream: (url: string, headers: Record<string, string>, body?: string) => EventStream;
    private readonly tokenStorage;
    private readonly fetchImpl;
    private readonly autoRefresh;
    private readonly tokensKey;
    private readonly userKey;
    private readonly expiresKey;
    private readonly verifierKey;
    private refreshing;
    private readonly storageCache;
    private readonly listeners;
    private readonly authService;
    private readonly storageService;
    constructor(options: BacletClientOptions);
    get auth(): BacletAuth;
    get storage(): BacletStorage;
    private createAuthService;
    private createStorageService;
    capabilities(): Promise<AuthCapabilities>;
    signUp(input: SignUpInput): Promise<BacletSession>;
    signIn(input: SignInInput): Promise<BacletSession>;
    signInAnonymously(): Promise<BacletSession>;
    /** The address where the user signs in with a provider. */
    getAuthorizationURL(provider: OAuthProvider, options?: OAuthSignInOptions): Promise<string>;
    /**
     * Signs in with a provider. A browser leaves the page, and `handleOAuthRedirect()` finishes on the
     * page it returns to. In React Native the person is signed in once this resolves.
     */
    signInWithProvider(provider: OAuthProvider, options?: OAuthSignInOptions): Promise<string>;
    getGoogleAuthorizationURL(options?: GoogleSignInOptions): Promise<string>;
    signInWithGoogle(options?: GoogleSignInOptions): Promise<string>;
    /** Finishes a provider sign-in. In a browser it reads the current address by default. */
    handleOAuthRedirect(url?: string): Promise<BacletSession | null>;
    /** Texts a sign-in code to a number such as +2348012345678. */
    sendPhoneCode(phone: string): Promise<void>;
    signInWithPhone(phone: string, code: string): Promise<BacletSession>;
    /** Runs one of the project's functions and returns its result. */
    callFunction<T = unknown>(name: string, data?: unknown): Promise<T>;
    verifyEmail(token: string): Promise<MessageResponse>;
    resendVerification(email: string): Promise<MessageResponse>;
    forgotPassword(email: string): Promise<MessageResponse>;
    resetPassword(token: string, password: string): Promise<MessageResponse>;
    getSession(): Promise<BacletSession | null>;
    /** Renews the session once, however many callers, tabs or requests ask at the same time. */
    refreshSession(refreshToken?: string): Promise<BacletSession>;
    private requestRefresh;
    private withRefreshLock;
    getUser(): Promise<BacletUser | null>;
    getUserByToken(accessToken: string): Promise<BacletUser>;
    signOutWithTokens(accessToken: string, refreshToken?: string): Promise<MessageResponse>;
    signOut(): Promise<void>;
    /** Changes the signed-in person's name or picture. */
    updateProfile(input: ProfileInput): Promise<BacletUser>;
    /** Changes the signed-in person's password. Their other devices are signed out. */
    changePassword(currentPassword: string, newPassword: string): Promise<void>;
    /**
     * Deletes the signed-in person's account and signs them out. App stores ask for a way to do this in
     * the app. Pass the password if the account has one. Rows and files stay, so remove what is theirs first.
     */
    deleteAccount(password?: string): Promise<void>;
    /** Stops this person's notifications on this phone, while the session still allows it. */
    private forgetPhone;
    /** Reads a small value that a part of the SDK keeps on this device. */
    saved(name: SavedValue): string | null;
    save(name: SavedValue, value: string | null): void;
    /** Calls the listener with the current session right away, then on every change. */
    onAuthStateChanged(listener: AuthStateListener): () => void;
    private authPath;
    private currentUser;
    private storageRequest;
    /** Identifies whose data this client reads, so cached rows and queued writes never cross users. */
    get dataScope(): string;
    dataRequest<T>(path: string, options?: RequestOptions): Promise<T>;
    private request;
    private throwResponseError;
    private readTokens;
    private readTokenExpiry;
    private writeSession;
    private applySession;
    private clearSession;
    private clearStorageCache;
    private emit;
    private tokensFromParams;
    private clearLocationFragment;
}
export declare function initializeBaclet(config: BacletConfig, name?: string): BacletClient;
export declare function getBaclet(name?: string): BacletClient;
export declare function getAuth(client?: BacletClient): BacletAuth;
export declare function createBacletClient(options: BacletClientOptions): BacletClient;
export declare function defineModel<const TName extends string, const TFields extends Record<string, ModelField>>(model: ModelDefinition<TName, TFields>): ModelDefinition<TName, TFields>;
export declare function defineConfig<const T extends BacletSchemaConfig>(config: T): T;
export declare const Baclet: typeof BacletClient;
export default BacletClient;
