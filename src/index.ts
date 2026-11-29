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
}

export interface ModelDefinition<
  TName extends string = string,
  TFields extends Record<string, ModelField> = Record<string, ModelField>,
> {
  name: TName;
  fields: TFields;
}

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

export interface BacletAuth {
  capabilities(): Promise<AuthCapabilities>;
  signUp(input: SignUpInput): Promise<BacletSession>;
  signIn(input: SignInInput): Promise<BacletSession>;
  signInAnonymously(): Promise<BacletSession>;
  getGoogleAuthorizationURL(options?: GoogleSignInOptions): Promise<string>;
  signInWithGoogle(options?: GoogleSignInOptions): Promise<string>;
  handleOAuthRedirect(): Promise<BacletSession | null>;
  verifyEmail(token: string): Promise<{ message: string }>;
  resendVerification(email: string): Promise<{ message: string }>;
  forgotPassword(email: string): Promise<{ message: string }>;
  resetPassword(token: string, password: string): Promise<{ message: string }>;
  getSession(): Promise<BacletSession | null>;
  refreshSession(refreshToken?: string): Promise<BacletSession>;
  getUser(): Promise<BacletUser | null>;
  getUserByToken(accessToken: string): Promise<BacletUser>;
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

const memoryValues = new Map<string, string>();

const memoryStorage: StorageLike = {
  getItem: (key) => memoryValues.get(key) ?? null,
  setItem: (key, value) => {
    memoryValues.set(key, value);
  },
  removeItem: (key) => {
    memoryValues.delete(key);
  },
};

function resolveStorage(storage: StorageLike | null | undefined): StorageLike {
  if (storage !== undefined) return storage ?? memoryStorage;
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    return memoryStorage;
  }
  return memoryStorage;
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
  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    throw new BacletError("Invalid BACLET API URL.", 400);
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
    throw new BacletError("Invalid BACLET API URL.", 400);
  }
  let pathname = parsed.pathname.replace(/\/+$/, "");
  if (pathname.endsWith("/v1")) pathname = pathname.slice(0, -3);
  parsed.pathname = pathname;
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/+$/, "");
}

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

function hasStatus(error: unknown, status: number): boolean {
  return error instanceof BacletError && error.status === status;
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

export class BacletClient {
  readonly apiUrl: string;
  readonly publishableKey: string;
  readonly storageBucket?: string;
  readonly secretKey?: string;
  readonly projectID: string;

  private readonly tokenStorage: StorageLike;
  private readonly fetchImpl: typeof fetch;
  private readonly autoRefresh: boolean;
  private readonly tokensKey: string;
  private readonly userKey: string;
  private readonly expiresKey: string;
  private readonly storageCache = new Map<string, StorageCacheEntry>();
  private readonly listeners = new Set<AuthStateListener>();
  private readonly authService: BacletAuth;
  private readonly storageService: BacletStorage;

  constructor(options: BacletClientOptions) {
    if (!options.publishableKey) {
      throw new BacletError("A BACLET publishable key is required.", 400);
    }
    validateSecretKey(options.secretKey);
    this.apiUrl = normalizeAPIURL(options.apiUrl);
    this.publishableKey = options.publishableKey;
    this.storageBucket = options.storageBucket?.trim() || undefined;
    this.secretKey = options.secretKey;
    this.projectID = projectIDFromPublishableKey(options.publishableKey);
    this.tokenStorage = resolveStorage(options.storage);
    this.fetchImpl = (options.fetch ?? globalThis.fetch).bind(globalThis);
    if (typeof this.fetchImpl !== "function") {
      throw new BacletError("This runtime does not provide fetch; pass options.fetch.", 500);
    }
    this.autoRefresh = options.autoRefresh ?? true;
    this.tokensKey = `baclet:${this.projectID}:tokens`;
    this.userKey = `baclet:${this.projectID}:user`;
    this.expiresKey = `baclet:${this.projectID}:expires_at`;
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
      handleOAuthRedirect: () => this.handleOAuthRedirect(),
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
      const query = new URLSearchParams({ bucket: bucketFor(input.bucket), key: input.key });
      if (input.expiresIn) query.set("expires_in", String(input.expiresIn));
      return `?${query.toString()}`;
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
      const query = new URLSearchParams({ bucket });
      if (input.prefix) query.set("prefix", input.prefix);
      if (input.cursor) query.set("cursor", input.cursor);
      if (input.limit) query.set("limit", String(input.limit));
      const key = cacheKey("list", bucket, input.prefix ?? "", input.cursor ?? "", input.limit ? String(input.limit) : "");
      const cached = readCache<StorageListPage>(key);
      if (cached) return cached;
      const result = await this.storageRequest<{ objects: StorageObject[]; next_cursor?: string }>(
        path(`/objects/list?${query.toString()}`),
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

  async getGoogleAuthorizationURL(options: GoogleSignInOptions = {}): Promise<string> {
    const query = options.redirectTo
      ? `?redirect_to=${encodeURIComponent(options.redirectTo)}`
      : "";
    const result = await this.request<GoogleURLResponse>(this.authPath(`/google/url${query}`));
    return result.url;
  }

  async signInWithGoogle(options: GoogleSignInOptions = {}): Promise<string> {
    const url = await this.getGoogleAuthorizationURL(options);
    if (options.redirect !== false && isBrowser()) {
      window.location.assign(url);
    }
    return url;
  }

  async handleOAuthRedirect(): Promise<BacletSession | null> {
    if (!isBrowser()) return null;
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const status = params.get("auth");
    if (!status) return null;
    this.clearLocationFragment();
    if (status === "error") {
      this.clearSession();
      throw new BacletError(params.get("reason") ?? "OAuth sign-in failed.", 400);
    }
    if (status !== "success") return null;
    const tokens = this.tokensFromParams(params);
    if (!tokens) {
      this.clearSession();
      throw new BacletError("OAuth response did not include tokens.", 400);
    }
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
    const tokens = this.readTokens();
    if (!tokens) return null;
    const cachedUser = parseUser(this.tokenStorage.getItem(this.userKey));
    const expiresAt = this.readTokenExpiry();
    if (cachedUser && expiresAt !== null && Date.now() < expiresAt - SESSION_REFRESH_SKEW_MS) {
      return { user: cachedUser, tokens };
    }
    if (this.autoRefresh && tokens.refresh_token && expiresAt !== null && Date.now() >= expiresAt - SESSION_REFRESH_SKEW_MS) {
      try {
        return await this.refreshSession(tokens.refresh_token);
      } catch (error) {
        if (!hasStatus(error, 401) && cachedUser && Date.now() < expiresAt) {
          return { user: cachedUser, tokens };
        }
        this.clearSession();
        return null;
      }
    }
    try {
      const user = await this.currentUser(tokens.access_token);
      const session = { user, tokens };
      this.writeSession(session);
      return session;
    } catch (error) {
      if (hasStatus(error, 401) && this.autoRefresh && tokens.refresh_token) {
        try {
          return await this.refreshSession(tokens.refresh_token);
        } catch {
          this.clearSession();
          return null;
        }
      }
      if (hasStatus(error, 401)) {
        this.clearSession();
        return null;
      }
      throw error;
    }
  }

  async refreshSession(refreshToken?: string): Promise<BacletSession> {
    const token = refreshToken ?? this.readTokens()?.refresh_token;
    if (!token) {
      throw new BacletError("No refresh token is available.", 401);
    }
    const result = await this.request<BacletSession>(this.authPath("/refresh"), {
      method: "POST",
      body: { refresh_token: token },
    });
    this.applySession(result);
    return result;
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

  onAuthStateChanged(listener: AuthStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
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
    const tokens = this.readTokens();
    const accessToken = options.accessToken ?? tokens?.access_token;
    try {
      return await this.request<T>(path, { ...options, accessToken });
    } catch (error) {
      if (!hasStatus(error, 401) || options.accessToken || !this.autoRefresh || !tokens?.refresh_token) {
        throw error;
      }
      const session = await this.refreshSession(tokens.refresh_token);
      return this.request<T>(path, { ...options, accessToken: session.tokens.access_token });
    }
  }

  async dataRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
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

  private tokensFromParams(params: URLSearchParams): BacletTokens | null {
    const accessToken = params.get("access_token");
    const refreshToken = params.get("refresh_token");
    const expiresIn = Number(params.get("expires_in"));
    const tokenType = params.get("token_type");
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
