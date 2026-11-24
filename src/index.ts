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

type GoogleURLResponse = {
  url: string;
};

type RequestOptions = {
  method?: string;
  body?: unknown;
  accessToken?: string;
};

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

function projectIDFromKey(publishableKey: string): string {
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
  readonly secretKey?: string;
  readonly projectID: string;

  private readonly storage: StorageLike;
  private readonly fetchImpl: typeof fetch;
  private readonly autoRefresh: boolean;
  private readonly tokensKey: string;
  private readonly userKey: string;
  private readonly listeners = new Set<AuthStateListener>();
  private readonly authService: BacletAuth;

  constructor(options: BacletClientOptions) {
    if (!options.publishableKey) {
      throw new BacletError("A BACLET publishable key is required.", 400);
    }
    validateSecretKey(options.secretKey);
    this.apiUrl = normalizeAPIURL(options.apiUrl);
    this.publishableKey = options.publishableKey;
    this.secretKey = options.secretKey;
    this.projectID = projectIDFromKey(options.publishableKey);
    this.storage = resolveStorage(options.storage);
    this.fetchImpl = (options.fetch ?? globalThis.fetch).bind(globalThis);
    if (typeof this.fetchImpl !== "function") {
      throw new BacletError("This runtime does not provide fetch; pass options.fetch.", 500);
    }
    this.autoRefresh = options.autoRefresh ?? true;
    this.tokensKey = `baclet:${this.projectID}:tokens`;
    this.userKey = `baclet:${this.projectID}:user`;
    this.authService = this.createAuthService();
  }

  get auth(): BacletAuth {
    return this.authService;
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
    this.storage.setItem(this.tokensKey, JSON.stringify(tokens));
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
    const tokens = parseTokens(this.storage.getItem(this.tokensKey));
    if (!tokens) this.storage.removeItem(this.tokensKey);
    return tokens;
  }

  private writeSession(session: BacletSession): void {
    this.storage.setItem(this.tokensKey, JSON.stringify(session.tokens));
    this.storage.setItem(this.userKey, JSON.stringify(session.user));
    this.emit(session);
  }

  private applySession(session: BacletSession): void {
    this.writeSession(session);
  }

  private clearSession(): void {
    this.storage.removeItem(this.tokensKey);
    this.storage.removeItem(this.userKey);
    this.emit(null);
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

export const Baclet = BacletClient;

export default BacletClient;
