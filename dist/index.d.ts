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
}
export interface ModelDefinition<TName extends string = string, TFields extends Record<string, ModelField> = Record<string, ModelField>> {
    name: TName;
    fields: TFields;
}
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
export declare function projectIDFromPublishableKey(publishableKey: string): string;
export declare class BacletError extends Error {
    readonly status: number;
    readonly details: unknown;
    constructor(message: string, status: number, details?: unknown);
}
export declare class BacletClient {
    readonly apiUrl: string;
    readonly publishableKey: string;
    readonly storageBucket?: string;
    readonly secretKey?: string;
    readonly projectID: string;
    private readonly tokenStorage;
    private readonly fetchImpl;
    private readonly autoRefresh;
    private readonly tokensKey;
    private readonly userKey;
    private readonly expiresKey;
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
    private storageRequest;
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
