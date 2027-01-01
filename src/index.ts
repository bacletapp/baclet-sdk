import { openFetchStream } from "./realtime/live.js";
import { base64URL, decodeQuery, encodeQuery, isReactNative, sha256, type BacletPlatform, type EventStream, type OwnBytes } from "./platform.js";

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

export type ModelFieldType =
  | "string"
  | "text"
  | "integer"
  | "decimal"
  | "boolean"
  | "uuid"
  | "timestamp"
  | "date"
  | "json"
  | "enum";

export interface ModelField {
  type: ModelFieldType;
  required?: boolean;
  default?: string | number | boolean | null | { expr: string };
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

export interface ModelDefinition<
  TName extends string = string,
  TFields extends Record<string, ModelField> = Record<string, ModelField>,
> {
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
  schema: { models: string | string[] };
  apiUrl?: string;
}

export type FieldValue<T extends ModelField> = T["type"] extends "string" | "text" | "uuid"
  ? string
  : T["type"] extends "integer" | "decimal"
    ? number
    : T["type"] extends "boolean"
      ? boolean
      : T["type"] extends "timestamp" | "date"
        ? string
        : T["type"] extends "json"
          ? unknown
          : T["type"] extends "enum"
            ? T["values"] extends readonly (infer V)[]
              ? V
              : string
            : never;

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

export type OAuthProvider =
  | "google"
  | "apple"
  | "facebook"
  | "github"
  | "microsoft"
  | "twitter"
  | "yahoo"
  | "oidc";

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

type GoogleURLResponse = {
  url: string;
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
  download(input: StorageObjectInput & { expiresIn?: number }): Promise<StorageDownload>;
  signedURL(input: StorageObjectInput & { expiresIn?: number }): Promise<string>;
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
  verifyEmail(token: string): Promise<{ message: string }>;
  resendVerification(email: string): Promise<{ message: string }>;
  forgotPassword(email: string): Promise<{ message: string }>;
  resetPassword(token: string, password: string): Promise<{ message: string }>;
  getSession(): Promise<BacletSession | null>;
  refreshSession(refreshToken?: string): Promise<BacletSession>;
  getUser(): Promise<BacletUser | null>;
  getUserByToken(accessToken: string): Promise<BacletUser>;
  updateProfile(input: ProfileInput): Promise<BacletUser>;
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  deleteAccount(password?: string): Promise<void>;
  signOut(): Promise<void>;
  signOutWithTokens(accessToken: string, refreshToken?: string): Promise<{ message: string }>;
  onAuthStateChanged(listener: AuthStateListener): () => void;
}

const bacletApps = new Map<string, BacletClient>();

const SESSION_REFRESH_SKEW_MS = 60_000;
const STORAGE_CACHE_TTL_MS = 30_000;
const STORAGE_DOWNLOAD_CACHE_TTL_MS = 5 * 60_000;
const STORAGE_CACHE_SEPARATOR = "\u0000";

type StorageCacheEntry = {
  expiresAt: number;
  value: unknown;
};

// Each client gets its own memory. Sharing it would hand one user's session to another on a server.
function createMemoryStorage(): StorageLike {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

function resolveStorage(storage: StorageLike | null | undefined): StorageLike {
  if (storage !== undefined) return storage ?? createMemoryStorage();
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    return createMemoryStorage();
  }
  return createMemoryStorage();
}

export function projectIDFromPublishableKey(publishableKey: string): string {
  const match = publishableKey.match(/^pb_([0-9a-fA-F-]{36})_/);
  if (!match) {
    throw new BacletError("Invalid BACLET publishable key.", 400);
  }
  return match[1];
}

function validateSecretKey(secretKey: string | undefined): void {
  if (secretKey === undefined) return;
  if (!/^sk_[A-Za-z0-9_-]{43}$/.test(secretKey)) {
    throw new BacletError("Invalid BACLET secret key.", 400);
  }
}

function normalizeAPIURL(apiUrl: string): string {
  const raw = apiUrl.trim();
  if (!raw) {
    throw new BacletError("A BACLET API URL is required.", 400);
  }
  const withProtocol = /^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  const match = withProtocol.match(/^(https?):\/\/([^\s/?#]+)([^\s?#]*)(?:[?#].*)?$/i);
  if (!match || !/^[^:]/.test(match[2])) {
    throw new BacletError("Invalid BACLET API URL.", 400);
  }
  let pathname = match[3].replace(/\/+$/, "");
  if (pathname.endsWith("/v1")) pathname = pathname.slice(0, -3);
  return `${match[1].toLowerCase()}://${match[2].toLowerCase()}${pathname}`.replace(/\/+$/, "");
}

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

function hasStatus(error: unknown, status: number): boolean {
  return error instanceof BacletError && error.status === status;
}

/** True when the server refused the session itself, rather than failing to answer. */
function isRejected(error: unknown): boolean {
  return hasStatus(error, 401) || hasStatus(error, 403);
}

const oauthReasons: Record<string, string> = {
  access_denied: "Sign-in was cancelled.",
  account_exists: "An account with this email already exists. Sign in the way you did before.",
  email_not_verified: "Verify your email with this provider first, then try again.",
  registration_disabled: "New accounts are not open right now.",
  user_disabled: "This account is turned off.",
};

/** Proves that the app that finishes a sign-in is the one that started it. */
async function createPKCE(platform?: BacletPlatform): Promise<{ verifier: string; challenge: string }> {
  const crypto = globalThis.crypto;
  const random = platform?.getRandomValues ?? (crypto?.getRandomValues ? (array: OwnBytes) => crypto.getRandomValues(array) : null);
  if (!random) {
    throw new BacletError("Secure random numbers are missing. In React Native, initialize with @baclet/sdk/react-native.", 500);
  }
  const verifier = base64URL(random(new Uint8Array(32)));
  const digest = crypto?.subtle
    ? new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))
    : sha256(verifier);
  return { verifier, challenge: base64URL(digest) };
}

function parseTokens(value: string | null): BacletTokens | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<BacletTokens>;
    if (
      typeof parsed.access_token !== "string" ||
      typeof parsed.refresh_token !== "string" ||
      typeof parsed.expires_in !== "number" ||
      typeof parsed.token_type !== "string"
    ) {
      return null;
    }
    return parsed as BacletTokens;
  } catch {
    return null;
  }
}

function parseUser(value: string | null): BacletUser | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<BacletUser>;
    if (!parsed || typeof parsed.id !== "string" || typeof parsed.display_name !== "string") return null;
    return parsed as BacletUser;
  } catch {
    return null;
  }
}

function parseResponse<T>(response: Response): Promise<T> {
  if (response.status === 204) return Promise.resolve(undefined as T);
  return response.text().then((text) => (text ? (JSON.parse(text) as T) : (undefined as T)));
}

export class BacletError extends Error {
  readonly status: number;
  readonly details: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = "BacletError";
    this.status = status;
    this.details = details;
  }
}

/** The phone's push token, and the last notification that was tapped. */
export type SavedValue = "push_token" | "push_opened";

const FORGET_PHONE_MS = 4000;

export class BacletClient {
  readonly apiUrl: string;
  readonly publishableKey: string;
  readonly storageBucket?: string;
  readonly secretKey?: string;
  readonly projectID: string;
  readonly platform?: BacletPlatform;
  /** Opens a stream of server events. */
  readonly openStream: (url: string, headers: Record<string, string>, body?: string) => EventStream;

  private readonly tokenStorage: StorageLike;
  private readonly fetchImpl: typeof fetch;
  private readonly autoRefresh: boolean;
  private readonly tokensKey: string;
  private readonly userKey: string;
  private readonly expiresKey: string;
  private readonly verifierKey: string;
  private refreshing: Promise<BacletSession> | null = null;
  private readonly storageCache = new Map<string, StorageCacheEntry>();
  private readonly listeners = new Set<AuthStateListener>();
  private readonly authService: BacletAuth;
  private readonly storageService: BacletStorage;

  constructor(options: BacletClientOptions) {
    if (!options.publishableKey) {
      throw new BacletError("A BACLET publishable key is required.", 400);
    }
    validateSecretKey(options.secretKey);
    if (options.secretKey && (isBrowser() || isReactNative())) {
      throw new BacletError("Never use a BACLET secret key in a browser or an app. Use the publishable key instead.", 400);
    }
    this.apiUrl = normalizeAPIURL(options.apiUrl);
    this.publishableKey = options.publishableKey;
    this.storageBucket = options.storageBucket?.trim() || undefined;
    this.secretKey = options.secretKey;
    this.projectID = projectIDFromPublishableKey(options.publishableKey);
    this.platform = options.platform;
    this.tokenStorage = resolveStorage(options.storage);
    this.fetchImpl = (options.fetch ?? globalThis.fetch).bind(globalThis);
    if (typeof this.fetchImpl !== "function") {
      throw new BacletError("This runtime does not provide fetch; pass options.fetch.", 500);
    }
    this.openStream = openFetchStream(this.fetchImpl);
    this.autoRefresh = options.autoRefresh ?? true;
    this.tokensKey = `baclet:${this.projectID}:tokens`;
    this.userKey = `baclet:${this.projectID}:user`;
    this.expiresKey = `baclet:${this.projectID}:expires_at`;
    this.verifierKey = `baclet:${this.projectID}:oauth_verifier`;
    this.authService = this.createAuthService();
    this.storageService = this.createStorageService();
  }

  get auth(): BacletAuth {
    return this.authService;
  }

  get storage(): BacletStorage {
    return this.storageService;
  }

  private createAuthService(): BacletAuth {
    return {
      capabilities: () => this.capabilities(),
      signUp: (input: SignUpInput) => this.signUp(input),
      signIn: (input: SignInInput) => this.signIn(input),
      signInAnonymously: () => this.signInAnonymously(),
      getGoogleAuthorizationURL: (options?: GoogleSignInOptions) => this.getGoogleAuthorizationURL(options),
      signInWithGoogle: (options?: GoogleSignInOptions) => this.signInWithGoogle(options),
      getAuthorizationURL: (provider: OAuthProvider, options?: OAuthSignInOptions) => this.getAuthorizationURL(provider, options),
      signInWithProvider: (provider: OAuthProvider, options?: OAuthSignInOptions) => this.signInWithProvider(provider, options),
      handleOAuthRedirect: (url?: string) => this.handleOAuthRedirect(url),
      sendPhoneCode: (phone: string) => this.sendPhoneCode(phone),
      signInWithPhone: (phone: string, code: string) => this.signInWithPhone(phone, code),
      verifyEmail: (token: string) => this.verifyEmail(token),
      resendVerification: (email: string) => this.resendVerification(email),
      forgotPassword: (email: string) => this.forgotPassword(email),
      resetPassword: (token: string, password: string) => this.resetPassword(token, password),
      getSession: () => this.getSession(),
      refreshSession: (refreshToken?: string) => this.refreshSession(refreshToken),
      getUser: () => this.getUser(),
      signOut: () => this.signOut(),
      signOutWithTokens: (accessToken: string, refreshToken?: string) => this.signOutWithTokens(accessToken, refreshToken),
      getUserByToken: (accessToken: string) => this.getUserByToken(accessToken),
      updateProfile: (input: ProfileInput) => this.updateProfile(input),
      changePassword: (currentPassword: string, newPassword: string) => this.changePassword(currentPassword, newPassword),
      deleteAccount: (password?: string) => this.deleteAccount(password),
      onAuthStateChanged: (listener: AuthStateListener) => this.onAuthStateChanged(listener),
    };
  }

  private createStorageService(): BacletStorage {
    const path = (suffix: string) => `/v1/projects/${this.projectID}/storage${suffix}`;
    const bucketFor = (bucket?: string) => {
      const resolved = bucket?.trim() || this.storageBucket;
      if (!resolved) {
        throw new BacletError(
          "A storage bucket is required. Set storageBucket when initializing BACLET or pass bucket to the storage call.",
          400,
        );
      }
      return resolved;
    };
    const objectQuery = (input: StorageObjectInput & { expiresIn?: number }) => {
      const query: Record<string, string> = { bucket: bucketFor(input.bucket), key: input.key };
      if (input.expiresIn) query.expires_in = String(input.expiresIn);
      return `?${encodeQuery(query)}`;
    };
    const cacheKey = (...parts: string[]) => parts.join(STORAGE_CACHE_SEPARATOR);
    const readCache = <T,>(key: string): T | undefined => {
      const entry = this.storageCache.get(key);
      if (!entry) return undefined;
      if (Date.now() >= entry.expiresAt) {
        this.storageCache.delete(key);
        return undefined;
      }
      return entry.value as T;
    };
    const writeCache = (key: string, value: unknown, ttl: number) => {
      if (ttl > 0) this.storageCache.set(key, { expiresAt: Date.now() + ttl, value });
    };
    const listPage = async (input: StorageListInput): Promise<StorageListPage> => {
      const bucket = bucketFor(input.bucket);
      const query: Record<string, string> = { bucket };
      if (input.prefix) query.prefix = input.prefix;
      if (input.cursor) query.cursor = input.cursor;
      if (input.limit) query.limit = String(input.limit);
      const key = cacheKey("list", bucket, input.prefix ?? "", input.cursor ?? "", input.limit ? String(input.limit) : "");
      const cached = readCache<StorageListPage>(key);
      if (cached) return cached;
      const result = await this.storageRequest<{ objects: StorageObject[]; next_cursor?: string }>(
        path(`/objects/list?${encodeQuery(query)}`),
      );
      const page: StorageListPage = {
        objects: result.objects,
        nextCursor: result.next_cursor || undefined,
      };
      writeCache(key, page, STORAGE_CACHE_TTL_MS);
      return page;
    };
    const info = async (input: StorageObjectInput): Promise<StorageObject> => {
      const bucket = bucketFor(input.bucket);
      const key = cacheKey("info", bucket, input.key);
      const cached = readCache<StorageObject>(key);
      if (cached) return cached;
      const object = await this.storageRequest<StorageObject>(path(`/objects/info${objectQuery(input)}`));
      writeCache(key, object, STORAGE_CACHE_TTL_MS);
      return object;
    };
    const download = async (input: StorageObjectInput & { expiresIn?: number }): Promise<StorageDownload> => {
      const bucket = bucketFor(input.bucket);
      const key = cacheKey("download", bucket, input.key, input.expiresIn ? String(input.expiresIn) : "");
      const cached = readCache<StorageDownload>(key);
      if (cached) return cached;
      const result = await this.storageRequest<StorageDownload>(path(`/objects${objectQuery(input)}`));
      const expiresAt = Date.parse(result.expires_at);
      if (Number.isFinite(expiresAt)) {
        const ttl = Math.min(expiresAt - Date.now() - SESSION_REFRESH_SKEW_MS, STORAGE_DOWNLOAD_CACHE_TTL_MS);
        writeCache(key, result, ttl);
      }
      return result;
    };
    return {
      upload: async (input: StorageUploadInput) => {
        const bucket = bucketFor(input.bucket);
        const upload = await this.storageRequest<StorageUploadResult>(path("/uploads"), {
          method: "POST",
          body: {
            bucket,
            key: input.key,
            size_bytes: input.sizeBytes ?? input.file.size,
            content_type: input.contentType ?? input.file.type,
            visibility: input.visibility ?? "private",
          },
        });
        let response: Response;
        if (upload.fields) {
          const form = new FormData();
          for (const [key, value] of Object.entries(upload.fields)) form.append(key, value);
          form.append("file", input.file, input.fileName ?? "upload.bin");
          response = await this.fetchImpl(upload.upload_url, { method: upload.method, body: form });
        } else {
          const headers: Record<string, string> = { ...(upload.headers ?? {}) };
          response = await this.fetchImpl(upload.upload_url, {
            method: upload.method,
            headers,
            body: input.file,
          });
        }
        if (!response.ok) await this.throwResponseError(response);
        const object = await this.storageRequest<StorageObject>(path("/uploads/complete"), {
          method: "POST",
          body: { token: upload.token },
        });
        this.clearStorageCache(bucket);
        return object;
      },
      download,
      signedURL: async (input) => (await download(input)).url,
      info,
      list: async (input) => (await listPage(input)).objects,
      listPage,
      remove: async (input) => {
        const bucket = bucketFor(input.bucket);
        await this.storageRequest<{ ok: boolean }>(path(`/objects${objectQuery(input)}`), { method: "DELETE" });
        this.clearStorageCache(bucket);
      },
      copy: async (input) => {
        const bucket = bucketFor(input.bucket);
        const object = await this.storageRequest<StorageObject>(path("/objects/copy"), {
          method: "POST",
          body: { bucket, from: input.from, to: input.to },
        });
        this.clearStorageCache(bucket);
        return object;
      },
      move: async (input) => {
        const bucket = bucketFor(input.bucket);
        const object = await this.storageRequest<StorageObject>(path("/objects/move"), {
          method: "POST",
          body: { bucket, from: input.from, to: input.to },
        });
        this.clearStorageCache(bucket);
        return object;
      },
    };
  }

  capabilities(): Promise<AuthCapabilities> {
    return this.request<AuthCapabilities>(`/v1/projects/${this.projectID}/auth/capabilities`);
  }

  async signUp(input: SignUpInput): Promise<BacletSession> {
    const result = await this.request<BacletSession>(this.authPath("/signup"), {
      method: "POST",
      body: {
        full_name: input.fullName,
        email: input.email,
        password: input.password,
      },
    });
    this.applySession(result);
    return result;
  }

  async signIn(input: SignInInput): Promise<BacletSession> {
    const result = await this.request<BacletSession>(this.authPath("/login"), {
      method: "POST",
      body: {
        email: input.email,
        password: input.password,
      },
    });
    this.applySession(result);
    return result;
  }

  async signInAnonymously(): Promise<BacletSession> {
    const result = await this.request<BacletSession>(this.authPath("/anonymous"), {
      method: "POST",
    });
    this.applySession(result);
    return result;
  }

  /** The address where the user signs in with a provider. */
  async getAuthorizationURL(provider: OAuthProvider, options: OAuthSignInOptions = {}): Promise<string> {
    await this.platform?.ready;
    const pkce = await createPKCE(this.platform);
    this.tokenStorage.setItem(this.verifierKey, pkce.verifier);
    const query: Record<string, string> = { code_challenge: pkce.challenge };
    if (options.redirectTo) query.redirect_to = options.redirectTo;
    const result = await this.request<GoogleURLResponse>(
      this.authPath(`/providers/${encodeURIComponent(provider)}/url?${encodeQuery(query)}`),
    );
    return result.url;
  }

  /**
   * Signs in with a provider. A browser leaves the page, and `handleOAuthRedirect()` finishes on the
   * page it returns to. In React Native the person is signed in once this resolves.
   */
  async signInWithProvider(provider: OAuthProvider, options: OAuthSignInOptions = {}): Promise<string> {
    if (options.redirect === false || (!isBrowser() && !isReactNative() && !this.platform?.openSignIn)) {
      return this.getAuthorizationURL(provider, options);
    }
    if (isBrowser()) {
      const url = await this.getAuthorizationURL(provider, options);
      window.location.assign(url);
      return url;
    }
    if (!this.platform?.openSignIn) {
      throw new BacletError("Pass browser from expo-web-browser to initializeBaclet() from @baclet/sdk/react-native.", 500);
    }
    if (!options.redirectTo) {
      throw new BacletError("Pass redirectTo with your app's address, such as com.mycompany.shop://callback.", 400);
    }
    const url = await this.getAuthorizationURL(provider, options);
    const returned = await this.platform.openSignIn(url, options.redirectTo);
    if (!returned) throw new BacletError(oauthReasons.access_denied, 400, { reason: "access_denied", provider });
    if (!(await this.handleOAuthRedirect(returned))) throw new BacletError("Sign-in did not finish.", 400, { reason: "sign_in_failed", provider });
    return url;
  }

  getGoogleAuthorizationURL(options: GoogleSignInOptions = {}): Promise<string> {
    return this.getAuthorizationURL("google", options);
  }

  signInWithGoogle(options: GoogleSignInOptions = {}): Promise<string> {
    return this.signInWithProvider("google", options);
  }

  /** Finishes a provider sign-in. In a browser it reads the current address by default. */
  async handleOAuthRedirect(url?: string): Promise<BacletSession | null> {
    if (url === undefined && !isBrowser()) return null;
    await this.platform?.ready;
    const hash = url === undefined ? window.location.hash : url.slice(url.indexOf("#"));
    const params = decodeQuery(hash.replace(/^#/, ""));
    const status = params.auth;
    if (status !== "success" && status !== "error") return null;
    if (url === undefined) this.clearLocationFragment();
    if (status === "error") {
      const reason = params.reason ?? "sign_in_failed";
      throw new BacletError(oauthReasons[reason] ?? "Sign-in did not finish.", 400, { reason, provider: params.provider ?? null });
    }
    const { code } = params;
    if (code) {
      const verifier = this.tokenStorage.getItem(this.verifierKey);
      this.tokenStorage.removeItem(this.verifierKey);
      if (!verifier) throw new BacletError("This sign-in was started somewhere else. Try again.", 400);
      const session = await this.request<BacletSession>(this.authPath("/exchange"), {
        method: "POST",
        body: { code, code_verifier: verifier },
      });
      this.applySession(session);
      return session;
    }
    const tokens = this.tokensFromParams(params);
    if (!tokens) throw new BacletError("OAuth response did not include tokens.", 400);
    this.tokenStorage.setItem(this.tokensKey, JSON.stringify(tokens));
    this.tokenStorage.removeItem(this.userKey);
    this.tokenStorage.removeItem(this.expiresKey);
    this.clearStorageCache();
    const session = await this.getSession();
    if (!session) {
      throw new BacletError("OAuth sign-in could not load the user.", 401);
    }
    return session;
  }

  /** Texts a sign-in code to a number such as +2348012345678. */
  async sendPhoneCode(phone: string): Promise<void> {
    await this.request<MessageResponse>(this.authPath("/phone/start"), { method: "POST", body: { phone } });
  }

  async signInWithPhone(phone: string, code: string): Promise<BacletSession> {
    const session = await this.request<BacletSession>(this.authPath("/phone/verify"), {
      method: "POST",
      body: { phone, code },
    });
    this.applySession(session);
    return session;
  }

  /** Runs one of the project's functions and returns its result. */
  async callFunction<T = unknown>(name: string, data?: unknown): Promise<T> {
    const response = await this.dataRequest<{ result: T }>(
      `/v1/projects/${this.projectID}/functions/${encodeURIComponent(name)}`,
      { method: "POST", body: { data: data ?? null } },
    );
    return response.result;
  }

  verifyEmail(token: string): Promise<MessageResponse> {
    return this.request<MessageResponse>(this.authPath("/verify-email"), {
      method: "POST",
      body: { token },
    });
  }

  resendVerification(email: string): Promise<MessageResponse> {
    return this.request<MessageResponse>(this.authPath("/resend-verification"), {
      method: "POST",
      body: { email },
    });
  }

  forgotPassword(email: string): Promise<MessageResponse> {
    return this.request<MessageResponse>(this.authPath("/forgot-password"), {
      method: "POST",
      body: { email },
    });
  }

  resetPassword(token: string, password: string): Promise<MessageResponse> {
    return this.request<MessageResponse>(this.authPath("/reset-password"), {
      method: "POST",
      body: { token, password },
    });
  }

  async getSession(): Promise<BacletSession | null> {
    if (this.platform?.ready) await this.platform.ready;
    const tokens = this.readTokens();
    if (!tokens) return null;
    const cachedUser = parseUser(this.tokenStorage.getItem(this.userKey));
    const expiresAt = this.readTokenExpiry();
    const stale = expiresAt !== null && Date.now() >= expiresAt - SESSION_REFRESH_SKEW_MS;
    if (cachedUser && expiresAt !== null && !stale) return { user: cachedUser, tokens };
    try {
      if (stale && this.autoRefresh && tokens.refresh_token) return await this.refreshSession();
      const session = { user: await this.currentUser(tokens.access_token), tokens };
      this.writeSession(session);
      return session;
    } catch (error) {
      if (!isRejected(error)) {
        // Being offline is not being signed out.
        if (cachedUser) return { user: cachedUser, tokens };
        throw error;
      }
      if (!stale && this.autoRefresh && tokens.refresh_token) {
        try {
          return await this.refreshSession();
        } catch (refreshError) {
          if (!isRejected(refreshError)) throw refreshError;
        }
      }
      this.clearSession();
      return null;
    }
  }

  /** Renews the session once, however many callers, tabs or requests ask at the same time. */
  async refreshSession(refreshToken?: string): Promise<BacletSession> {
    if (this.platform?.ready) await this.platform.ready;
    const tokens = this.readTokens();
    const token = refreshToken ?? tokens?.refresh_token;
    if (!token) {
      throw new BacletError("No refresh token is available.", 401);
    }
    if (token !== tokens?.refresh_token) return this.requestRefresh(token);
    this.refreshing ??= this.withRefreshLock(async () => {
      const current = this.readTokens();
      const user = parseUser(this.tokenStorage.getItem(this.userKey));
      // Another tab renewed the session while this one waited.
      if (current && user && current.refresh_token !== token) return { user, tokens: current };
      return this.requestRefresh(token);
    }).finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async requestRefresh(token: string): Promise<BacletSession> {
    const result = await this.request<BacletSession>(this.authPath("/refresh"), {
      method: "POST",
      body: { refresh_token: token },
    });
    this.applySession(result);
    return result;
  }

  private withRefreshLock<T>(work: () => Promise<T>): Promise<T> {
    const locks = isBrowser() ? globalThis.navigator?.locks : undefined;
    if (!locks) return work();
    return locks.request(`baclet:${this.projectID}:refresh`, work) as Promise<T>;
  }

  getUser(): Promise<BacletUser | null> {
    return this.getSession().then((session) => session?.user ?? null);
  }

  getUserByToken(accessToken: string): Promise<BacletUser> {
    return this.currentUser(accessToken);
  }

  async signOutWithTokens(accessToken: string, refreshToken?: string): Promise<MessageResponse> {
    return this.request<MessageResponse>(this.authPath("/logout"), {
      method: "POST",
      body: { refresh_token: refreshToken },
      accessToken,
    });
  }

  async signOut(): Promise<void> {
    if (this.platform?.ready) await this.platform.ready;
    if (this.readTokens()) await this.forgetPhone();
    const tokens = this.readTokens();
    if (!tokens) {
      this.clearSession();
      return;
    }
    try {
      await this.signOutWithTokens(tokens.access_token, tokens.refresh_token);
    } catch (error) {
      if (!hasStatus(error, 401)) throw error;
    } finally {
      this.clearSession();
    }
  }

  /** Changes the signed-in person's name or picture. */
  async updateProfile(input: ProfileInput): Promise<BacletUser> {
    const body: Record<string, string> = {};
    if (input.displayName !== undefined) body.display_name = input.displayName;
    if (input.avatarURL !== undefined) body.avatar_url = input.avatarURL ?? "";
    const { user } = await this.storageRequest<{ user: BacletUser }>(this.authPath("/me"), { method: "PATCH", body });
    const tokens = this.readTokens();
    this.tokenStorage.setItem(this.userKey, JSON.stringify(user));
    if (tokens) this.emit({ user, tokens });
    return user;
  }

  /** Changes the signed-in person's password. Their other devices are signed out. */
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.storageRequest<MessageResponse>(this.authPath("/change-password"), {
      method: "POST",
      body: { current_password: currentPassword, new_password: newPassword },
    });
  }

  /**
   * Deletes the signed-in person's account and signs them out. App stores ask for a way to do this in
   * the app. Pass the password if the account has one. Rows and files stay, so remove what is theirs first.
   */
  async deleteAccount(password?: string): Promise<void> {
    await this.storageRequest<MessageResponse>(this.authPath("/delete-account"), { method: "POST", body: password === undefined ? {} : { password } });
    this.save("push_token", null);
    this.clearSession();
  }

  /** Stops this person's notifications on this phone, while the session still allows it. */
  private async forgetPhone(): Promise<void> {
    const token = this.saved("push_token");
    if (!token) return;
    const removed = this.dataRequest(`/v1/projects/${this.projectID}/push/devices`, { method: "DELETE", body: { token } }).then(
      () => this.save("push_token", null),
      () => {},
    );
    // A slow connection must not keep a person signed in.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([removed, new Promise((resolve) => { timer = setTimeout(resolve, FORGET_PHONE_MS); })]);
    clearTimeout(timer);
  }

  /** Reads a small value that a part of the SDK keeps on this device. */
  saved(name: SavedValue): string | null {
    return this.tokenStorage.getItem(`baclet:${this.projectID}:${name}`);
  }

  save(name: SavedValue, value: string | null): void {
    const key = `baclet:${this.projectID}:${name}`;
    if (value === null) this.tokenStorage.removeItem(key);
    else this.tokenStorage.setItem(key, value);
  }

  /** Calls the listener with the current session right away, then on every change. */
  onAuthStateChanged(listener: AuthStateListener): () => void {
    let notified = false;
    const wrapped: AuthStateListener = (session) => {
      notified = true;
      listener(session);
    };
    this.listeners.add(wrapped);
    void this.getSession()
      .catch(() => null)
      .then((session) => {
        if (!notified && this.listeners.has(wrapped)) wrapped(session);
      });
    return () => {
      this.listeners.delete(wrapped);
    };
  }

  private authPath(suffix: string): string {
    return `/v1/auth/${this.projectID}${suffix}`;
  }

  private currentUser(accessToken: string): Promise<BacletUser> {
    return this.request<{ user: BacletUser }>(this.authPath("/me"), {
      accessToken,
    }).then((result) => result.user);
  }

  private async storageRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
    if (this.platform?.ready) await this.platform.ready;
    const tokens = this.readTokens();
    const accessToken = options.accessToken ?? tokens?.access_token;
    try {
      return await this.request<T>(path, { ...options, accessToken });
    } catch (error) {
      if (!hasStatus(error, 401) || options.accessToken || !this.autoRefresh || !tokens?.refresh_token) {
        throw error;
      }
      // Another request or tab may already hold a newer token.
      const current = this.readTokens();
      if (current && current.access_token !== accessToken) {
        return this.request<T>(path, { ...options, accessToken: current.access_token });
      }
      let session: BacletSession;
      try {
        session = await this.refreshSession();
      } catch (refreshError) {
        if (isRejected(refreshError)) this.clearSession();
        throw refreshError;
      }
      return this.request<T>(path, { ...options, accessToken: session.tokens.access_token });
    }
  }

  /** Identifies whose data this client reads, so cached rows and queued writes never cross users. */
  get dataScope(): string {
    if (this.secretKey) return `${this.publishableKey}#admin`;
    const userID = parseUser(this.tokenStorage.getItem(this.userKey))?.id;
    return userID ? `${this.publishableKey}#${userID}` : this.publishableKey;
  }

  async dataRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
    // A secret key acts as the project's admin, so it replaces the signed-in user.
    if (this.secretKey) return this.request<T>(path, { ...options, accessToken: this.secretKey });
    return this.storageRequest<T>(path, options);
  }

  private async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Baclet-Publishable-Key": this.publishableKey,
    };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (options.accessToken) headers.Authorization = `Bearer ${options.accessToken}`;
    const response = await this.fetchImpl(`${this.apiUrl}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    if (!response.ok) return this.throwResponseError(response);
    return parseResponse<T>(response);
  }

  private async throwResponseError(response: Response): Promise<never> {
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = undefined;
    }
    const body = payload as Record<string, unknown> | null;
    const message =
      (typeof body?.detail === "string" && body.detail) ||
      (typeof body?.message === "string" && body.message) ||
      (typeof body?.title === "string" && body.title) ||
      `BACLET request failed with status ${response.status}`;
    throw new BacletError(message, response.status, payload);
  }

  private readTokens(): BacletTokens | null {
    const tokens = parseTokens(this.tokenStorage.getItem(this.tokensKey));
    if (!tokens) this.tokenStorage.removeItem(this.tokensKey);
    return tokens;
  }

  private readTokenExpiry(): number | null {
    const value = Number(this.tokenStorage.getItem(this.expiresKey));
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  private writeSession(session: BacletSession): void {
    const expiresAt = Date.now() + Math.max(0, session.tokens.expires_in) * 1000;
    this.tokenStorage.setItem(this.tokensKey, JSON.stringify(session.tokens));
    this.tokenStorage.setItem(this.userKey, JSON.stringify(session.user));
    this.tokenStorage.setItem(this.expiresKey, String(expiresAt));
    this.emit(session);
  }

  private applySession(session: BacletSession): void {
    this.clearStorageCache();
    this.writeSession(session);
  }

  private clearSession(): void {
    this.tokenStorage.removeItem(this.tokensKey);
    this.tokenStorage.removeItem(this.userKey);
    this.tokenStorage.removeItem(this.expiresKey);
    this.clearStorageCache();
    this.emit(null);
  }

  private clearStorageCache(bucket?: string): void {
    if (!bucket) {
      this.storageCache.clear();
      return;
    }
    for (const key of this.storageCache.keys()) {
      if (
        key.startsWith(`list${STORAGE_CACHE_SEPARATOR}${bucket}${STORAGE_CACHE_SEPARATOR}`) ||
        key.startsWith(`info${STORAGE_CACHE_SEPARATOR}${bucket}${STORAGE_CACHE_SEPARATOR}`) ||
        key.startsWith(`download${STORAGE_CACHE_SEPARATOR}${bucket}${STORAGE_CACHE_SEPARATOR}`)
      ) {
        this.storageCache.delete(key);
      }
    }
  }

  private emit(session: BacletSession | null): void {
    for (const listener of this.listeners) listener(session);
  }

  private tokensFromParams(params: Record<string, string>): BacletTokens | null {
    const accessToken = params.access_token;
    const refreshToken = params.refresh_token;
    const expiresIn = Number(params.expires_in);
    const tokenType = params.token_type;
    if (!accessToken || !refreshToken || !Number.isFinite(expiresIn) || !tokenType) {
      return null;
    }
    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: expiresIn,
      token_type: tokenType,
    };
  }

  private clearLocationFragment(): void {
    if (isBrowser()) {
      window.history.replaceState(null, document.title, window.location.pathname + window.location.search);
    }
  }
}

export function initializeBaclet(config: BacletConfig, name = "DEFAULT"): BacletClient {
  const existing = bacletApps.get(name);
  if (existing) {
    if (
      existing.apiUrl !== normalizeAPIURL(config.apiUrl) ||
      existing.publishableKey !== config.publishableKey ||
      existing.storageBucket !== config.storageBucket?.trim() ||
      existing.secretKey !== config.secretKey
    ) {
      throw new BacletError(`BACLET app "${name}" already exists with different credentials.`, 409);
    }
    return existing;
  }
  const client = new BacletClient(config);
  bacletApps.set(name, client);
  return client;
}

export function getBaclet(name = "DEFAULT"): BacletClient {
  const client = bacletApps.get(name);
  if (!client) {
    throw new BacletError(`No BACLET app named "${name}" has been initialized.`, 404);
  }
  return client;
}

export function getAuth(client: BacletClient = getBaclet()) {
  return client.auth;
}

export function createBacletClient(options: BacletClientOptions): BacletClient {
  return new BacletClient(options);
}

export function defineModel<
  const TName extends string,
  const TFields extends Record<string, ModelField>,
>(model: ModelDefinition<TName, TFields>): ModelDefinition<TName, TFields> {
  return model;
}

export function defineConfig<const T extends BacletSchemaConfig>(config: T): T {
  return config;
}

export const Baclet = BacletClient;

export default BacletClient;
