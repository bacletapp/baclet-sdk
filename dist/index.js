const bacletApps = new Map();
const SESSION_REFRESH_SKEW_MS = 60_000;
const STORAGE_CACHE_TTL_MS = 30_000;
const STORAGE_DOWNLOAD_CACHE_TTL_MS = 5 * 60_000;
const STORAGE_CACHE_SEPARATOR = "\u0000";
// Each client gets its own memory. Sharing it would hand one user's session to another on a server.
function createMemoryStorage() {
    const values = new Map();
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
function resolveStorage(storage) {
    if (storage !== undefined)
        return storage ?? createMemoryStorage();
    try {
        if (typeof localStorage !== "undefined")
            return localStorage;
    }
    catch {
        return createMemoryStorage();
    }
    return createMemoryStorage();
}
export function projectIDFromPublishableKey(publishableKey) {
    const match = publishableKey.match(/^pb_([0-9a-fA-F-]{36})_/);
    if (!match) {
        throw new BacletError("Invalid BACLET publishable key.", 400);
    }
    return match[1];
}
function validateSecretKey(secretKey) {
    if (secretKey === undefined)
        return;
    if (!/^sk_[A-Za-z0-9_-]{43}$/.test(secretKey)) {
        throw new BacletError("Invalid BACLET secret key.", 400);
    }
}
function normalizeAPIURL(apiUrl) {
    const raw = apiUrl.trim();
    if (!raw) {
        throw new BacletError("A BACLET API URL is required.", 400);
    }
    const withProtocol = /^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    let parsed;
    try {
        parsed = new URL(withProtocol);
    }
    catch {
        throw new BacletError("Invalid BACLET API URL.", 400);
    }
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
        throw new BacletError("Invalid BACLET API URL.", 400);
    }
    let pathname = parsed.pathname.replace(/\/+$/, "");
    if (pathname.endsWith("/v1"))
        pathname = pathname.slice(0, -3);
    parsed.pathname = pathname;
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString().replace(/\/+$/, "");
}
function isBrowser() {
    return typeof window !== "undefined" && typeof document !== "undefined";
}
function hasStatus(error, status) {
    return error instanceof BacletError && error.status === status;
}
/** True when the server refused the session itself, rather than failing to answer. */
function isRejected(error) {
    return hasStatus(error, 401) || hasStatus(error, 403);
}
const oauthReasons = {
    access_denied: "Sign-in was cancelled.",
    account_exists: "An account with this email already exists. Sign in the way you did before.",
    email_not_verified: "Verify your email with this provider first, then try again.",
    registration_disabled: "New accounts are not open right now.",
    user_disabled: "This account is turned off.",
};
function base64URL(bytes) {
    let text = "";
    for (const byte of bytes)
        text += String.fromCharCode(byte);
    return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
/** Returns null where the browser offers no cryptography, such as plain http pages. */
async function createPKCE() {
    const crypto = globalThis.crypto;
    if (!crypto?.subtle)
        return null;
    const verifier = base64URL(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    return { verifier, challenge: base64URL(new Uint8Array(digest)) };
}
function parseTokens(value) {
    if (!value)
        return null;
    try {
        const parsed = JSON.parse(value);
        if (typeof parsed.access_token !== "string" ||
            typeof parsed.refresh_token !== "string" ||
            typeof parsed.expires_in !== "number" ||
            typeof parsed.token_type !== "string") {
            return null;
        }
        return parsed;
    }
    catch {
        return null;
    }
}
function parseUser(value) {
    if (!value)
        return null;
    try {
        const parsed = JSON.parse(value);
        if (!parsed || typeof parsed.id !== "string" || typeof parsed.display_name !== "string")
            return null;
        return parsed;
    }
    catch {
        return null;
    }
}
function parseResponse(response) {
    if (response.status === 204)
        return Promise.resolve(undefined);
    return response.text().then((text) => (text ? JSON.parse(text) : undefined));
}
export class BacletError extends Error {
    status;
    details;
    constructor(message, status, details) {
        super(message);
        this.name = "BacletError";
        this.status = status;
        this.details = details;
    }
}
export class BacletClient {
    apiUrl;
    publishableKey;
    storageBucket;
    secretKey;
    projectID;
    tokenStorage;
    fetchImpl;
    autoRefresh;
    tokensKey;
    userKey;
    expiresKey;
    verifierKey;
    refreshing = null;
    storageCache = new Map();
    listeners = new Set();
    authService;
    storageService;
    constructor(options) {
        if (!options.publishableKey) {
            throw new BacletError("A BACLET publishable key is required.", 400);
        }
        validateSecretKey(options.secretKey);
        if (options.secretKey && isBrowser()) {
            throw new BacletError("Never use a BACLET secret key in a browser. Use the publishable key instead.", 400);
        }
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
        this.verifierKey = `baclet:${this.projectID}:oauth_verifier`;
        this.authService = this.createAuthService();
        this.storageService = this.createStorageService();
    }
    get auth() {
        return this.authService;
    }
    get storage() {
        return this.storageService;
    }
    createAuthService() {
        return {
            capabilities: () => this.capabilities(),
            signUp: (input) => this.signUp(input),
            signIn: (input) => this.signIn(input),
            signInAnonymously: () => this.signInAnonymously(),
            getGoogleAuthorizationURL: (options) => this.getGoogleAuthorizationURL(options),
            signInWithGoogle: (options) => this.signInWithGoogle(options),
            getAuthorizationURL: (provider, options) => this.getAuthorizationURL(provider, options),
            signInWithProvider: (provider, options) => this.signInWithProvider(provider, options),
            handleOAuthRedirect: (url) => this.handleOAuthRedirect(url),
            sendPhoneCode: (phone) => this.sendPhoneCode(phone),
            signInWithPhone: (phone, code) => this.signInWithPhone(phone, code),
            verifyEmail: (token) => this.verifyEmail(token),
            resendVerification: (email) => this.resendVerification(email),
            forgotPassword: (email) => this.forgotPassword(email),
            resetPassword: (token, password) => this.resetPassword(token, password),
            getSession: () => this.getSession(),
            refreshSession: (refreshToken) => this.refreshSession(refreshToken),
            getUser: () => this.getUser(),
            signOut: () => this.signOut(),
            signOutWithTokens: (accessToken, refreshToken) => this.signOutWithTokens(accessToken, refreshToken),
            getUserByToken: (accessToken) => this.getUserByToken(accessToken),
            onAuthStateChanged: (listener) => this.onAuthStateChanged(listener),
        };
    }
    createStorageService() {
        const path = (suffix) => `/v1/projects/${this.projectID}/storage${suffix}`;
        const bucketFor = (bucket) => {
            const resolved = bucket?.trim() || this.storageBucket;
            if (!resolved) {
                throw new BacletError("A storage bucket is required. Set storageBucket when initializing BACLET or pass bucket to the storage call.", 400);
            }
            return resolved;
        };
        const objectQuery = (input) => {
            const query = new URLSearchParams({ bucket: bucketFor(input.bucket), key: input.key });
            if (input.expiresIn)
                query.set("expires_in", String(input.expiresIn));
            return `?${query.toString()}`;
        };
        const cacheKey = (...parts) => parts.join(STORAGE_CACHE_SEPARATOR);
        const readCache = (key) => {
            const entry = this.storageCache.get(key);
            if (!entry)
                return undefined;
            if (Date.now() >= entry.expiresAt) {
                this.storageCache.delete(key);
                return undefined;
            }
            return entry.value;
        };
        const writeCache = (key, value, ttl) => {
            if (ttl > 0)
                this.storageCache.set(key, { expiresAt: Date.now() + ttl, value });
        };
        const listPage = async (input) => {
            const bucket = bucketFor(input.bucket);
            const query = new URLSearchParams({ bucket });
            if (input.prefix)
                query.set("prefix", input.prefix);
            if (input.cursor)
                query.set("cursor", input.cursor);
            if (input.limit)
                query.set("limit", String(input.limit));
            const key = cacheKey("list", bucket, input.prefix ?? "", input.cursor ?? "", input.limit ? String(input.limit) : "");
            const cached = readCache(key);
            if (cached)
                return cached;
            const result = await this.storageRequest(path(`/objects/list?${query.toString()}`));
            const page = {
                objects: result.objects,
                nextCursor: result.next_cursor || undefined,
            };
            writeCache(key, page, STORAGE_CACHE_TTL_MS);
            return page;
        };
        const info = async (input) => {
            const bucket = bucketFor(input.bucket);
            const key = cacheKey("info", bucket, input.key);
            const cached = readCache(key);
            if (cached)
                return cached;
            const object = await this.storageRequest(path(`/objects/info${objectQuery(input)}`));
            writeCache(key, object, STORAGE_CACHE_TTL_MS);
            return object;
        };
        const download = async (input) => {
            const bucket = bucketFor(input.bucket);
            const key = cacheKey("download", bucket, input.key, input.expiresIn ? String(input.expiresIn) : "");
            const cached = readCache(key);
            if (cached)
                return cached;
            const result = await this.storageRequest(path(`/objects${objectQuery(input)}`));
            const expiresAt = Date.parse(result.expires_at);
            if (Number.isFinite(expiresAt)) {
                const ttl = Math.min(expiresAt - Date.now() - SESSION_REFRESH_SKEW_MS, STORAGE_DOWNLOAD_CACHE_TTL_MS);
                writeCache(key, result, ttl);
            }
            return result;
        };
        return {
            upload: async (input) => {
                const bucket = bucketFor(input.bucket);
                const upload = await this.storageRequest(path("/uploads"), {
                    method: "POST",
                    body: {
                        bucket,
                        key: input.key,
                        size_bytes: input.sizeBytes ?? input.file.size,
                        content_type: input.contentType ?? input.file.type,
                        visibility: input.visibility ?? "private",
                    },
                });
                let response;
                if (upload.fields) {
                    const form = new FormData();
                    for (const [key, value] of Object.entries(upload.fields))
                        form.append(key, value);
                    form.append("file", input.file, input.fileName ?? "upload.bin");
                    response = await this.fetchImpl(upload.upload_url, { method: upload.method, body: form });
                }
                else {
                    const headers = { ...(upload.headers ?? {}) };
                    response = await this.fetchImpl(upload.upload_url, {
                        method: upload.method,
                        headers,
                        body: input.file,
                    });
                }
                if (!response.ok)
                    await this.throwResponseError(response);
                const object = await this.storageRequest(path("/uploads/complete"), {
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
                await this.storageRequest(path(`/objects${objectQuery(input)}`), { method: "DELETE" });
                this.clearStorageCache(bucket);
            },
            copy: async (input) => {
                const bucket = bucketFor(input.bucket);
                const object = await this.storageRequest(path("/objects/copy"), {
                    method: "POST",
                    body: { bucket, from: input.from, to: input.to },
                });
                this.clearStorageCache(bucket);
                return object;
            },
            move: async (input) => {
                const bucket = bucketFor(input.bucket);
                const object = await this.storageRequest(path("/objects/move"), {
                    method: "POST",
                    body: { bucket, from: input.from, to: input.to },
                });
                this.clearStorageCache(bucket);
                return object;
            },
        };
    }
    capabilities() {
        return this.request(`/v1/projects/${this.projectID}/auth/capabilities`);
    }
    async signUp(input) {
        const result = await this.request(this.authPath("/signup"), {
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
    async signIn(input) {
        const result = await this.request(this.authPath("/login"), {
            method: "POST",
            body: {
                email: input.email,
                password: input.password,
            },
        });
        this.applySession(result);
        return result;
    }
    async signInAnonymously() {
        const result = await this.request(this.authPath("/anonymous"), {
            method: "POST",
        });
        this.applySession(result);
        return result;
    }
    /** The address where the user signs in with a provider. */
    async getAuthorizationURL(provider, options = {}) {
        const query = new URLSearchParams();
        if (options.redirectTo)
            query.set("redirect_to", options.redirectTo);
        const pkce = await createPKCE();
        if (pkce) {
            this.tokenStorage.setItem(this.verifierKey, pkce.verifier);
            query.set("code_challenge", pkce.challenge);
        }
        else {
            this.tokenStorage.removeItem(this.verifierKey);
        }
        const suffix = query.size ? `?${query.toString()}` : "";
        const result = await this.request(this.authPath(`/providers/${encodeURIComponent(provider)}/url${suffix}`));
        return result.url;
    }
    async signInWithProvider(provider, options = {}) {
        const url = await this.getAuthorizationURL(provider, options);
        if (options.redirect !== false && isBrowser())
            window.location.assign(url);
        return url;
    }
    getGoogleAuthorizationURL(options = {}) {
        return this.getAuthorizationURL("google", options);
    }
    signInWithGoogle(options = {}) {
        return this.signInWithProvider("google", options);
    }
    /** Finishes a provider sign-in. In a browser it reads the current address by default. */
    async handleOAuthRedirect(url) {
        if (url === undefined && !isBrowser())
            return null;
        const hash = url === undefined ? window.location.hash : url.slice(url.indexOf("#"));
        const params = new URLSearchParams(hash.replace(/^#/, ""));
        const status = params.get("auth");
        if (status !== "success" && status !== "error")
            return null;
        if (url === undefined)
            this.clearLocationFragment();
        if (status === "error") {
            const reason = params.get("reason") ?? "sign_in_failed";
            throw new BacletError(oauthReasons[reason] ?? "Sign-in did not finish.", 400, { reason, provider: params.get("provider") });
        }
        const code = params.get("code");
        if (code) {
            const verifier = this.tokenStorage.getItem(this.verifierKey);
            this.tokenStorage.removeItem(this.verifierKey);
            if (!verifier)
                throw new BacletError("This sign-in was started somewhere else. Try again.", 400);
            const session = await this.request(this.authPath("/exchange"), {
                method: "POST",
                body: { code, code_verifier: verifier },
            });
            this.applySession(session);
            return session;
        }
        const tokens = this.tokensFromParams(params);
        if (!tokens)
            throw new BacletError("OAuth response did not include tokens.", 400);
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
    async sendPhoneCode(phone) {
        await this.request(this.authPath("/phone/start"), { method: "POST", body: { phone } });
    }
    async signInWithPhone(phone, code) {
        const session = await this.request(this.authPath("/phone/verify"), {
            method: "POST",
            body: { phone, code },
        });
        this.applySession(session);
        return session;
    }
    /** Runs one of the project's functions and returns its result. */
    async callFunction(name, data) {
        const response = await this.dataRequest(`/v1/projects/${this.projectID}/functions/${encodeURIComponent(name)}`, { method: "POST", body: { data: data ?? null } });
        return response.result;
    }
    verifyEmail(token) {
        return this.request(this.authPath("/verify-email"), {
            method: "POST",
            body: { token },
        });
    }
    resendVerification(email) {
        return this.request(this.authPath("/resend-verification"), {
            method: "POST",
            body: { email },
        });
    }
    forgotPassword(email) {
        return this.request(this.authPath("/forgot-password"), {
            method: "POST",
            body: { email },
        });
    }
    resetPassword(token, password) {
        return this.request(this.authPath("/reset-password"), {
            method: "POST",
            body: { token, password },
        });
    }
    async getSession() {
        const tokens = this.readTokens();
        if (!tokens)
            return null;
        const cachedUser = parseUser(this.tokenStorage.getItem(this.userKey));
        const expiresAt = this.readTokenExpiry();
        const stale = expiresAt !== null && Date.now() >= expiresAt - SESSION_REFRESH_SKEW_MS;
        if (cachedUser && expiresAt !== null && !stale)
            return { user: cachedUser, tokens };
        try {
            if (stale && this.autoRefresh && tokens.refresh_token)
                return await this.refreshSession();
            const session = { user: await this.currentUser(tokens.access_token), tokens };
            this.writeSession(session);
            return session;
        }
        catch (error) {
            if (!isRejected(error)) {
                // Being offline is not being signed out.
                if (cachedUser)
                    return { user: cachedUser, tokens };
                throw error;
            }
            if (!stale && this.autoRefresh && tokens.refresh_token) {
                try {
                    return await this.refreshSession();
                }
                catch (refreshError) {
                    if (!isRejected(refreshError))
                        throw refreshError;
                }
            }
            this.clearSession();
            return null;
        }
    }
    /** Renews the session once, however many callers, tabs or requests ask at the same time. */
    async refreshSession(refreshToken) {
        const tokens = this.readTokens();
        const token = refreshToken ?? tokens?.refresh_token;
        if (!token) {
            throw new BacletError("No refresh token is available.", 401);
        }
        if (token !== tokens?.refresh_token)
            return this.requestRefresh(token);
        this.refreshing ??= this.withRefreshLock(async () => {
            const current = this.readTokens();
            const user = parseUser(this.tokenStorage.getItem(this.userKey));
            // Another tab renewed the session while this one waited.
            if (current && user && current.refresh_token !== token)
                return { user, tokens: current };
            return this.requestRefresh(token);
        }).finally(() => {
            this.refreshing = null;
        });
        return this.refreshing;
    }
    async requestRefresh(token) {
        const result = await this.request(this.authPath("/refresh"), {
            method: "POST",
            body: { refresh_token: token },
        });
        this.applySession(result);
        return result;
    }
    withRefreshLock(work) {
        const locks = isBrowser() ? globalThis.navigator?.locks : undefined;
        if (!locks)
            return work();
        return locks.request(`baclet:${this.projectID}:refresh`, work);
    }
    getUser() {
        return this.getSession().then((session) => session?.user ?? null);
    }
    getUserByToken(accessToken) {
        return this.currentUser(accessToken);
    }
    async signOutWithTokens(accessToken, refreshToken) {
        return this.request(this.authPath("/logout"), {
            method: "POST",
            body: { refresh_token: refreshToken },
            accessToken,
        });
    }
    async signOut() {
        const tokens = this.readTokens();
        if (!tokens) {
            this.clearSession();
            return;
        }
        try {
            await this.signOutWithTokens(tokens.access_token, tokens.refresh_token);
        }
        catch (error) {
            if (!hasStatus(error, 401))
                throw error;
        }
        finally {
            this.clearSession();
        }
    }
    /** Calls the listener with the current session right away, then on every change. */
    onAuthStateChanged(listener) {
        let notified = false;
        const wrapped = (session) => {
            notified = true;
            listener(session);
        };
        this.listeners.add(wrapped);
        void this.getSession()
            .catch(() => null)
            .then((session) => {
            if (!notified && this.listeners.has(wrapped))
                wrapped(session);
        });
        return () => {
            this.listeners.delete(wrapped);
        };
    }
    authPath(suffix) {
        return `/v1/auth/${this.projectID}${suffix}`;
    }
    currentUser(accessToken) {
        return this.request(this.authPath("/me"), {
            accessToken,
        }).then((result) => result.user);
    }
    async storageRequest(path, options = {}) {
        const tokens = this.readTokens();
        const accessToken = options.accessToken ?? tokens?.access_token;
        try {
            return await this.request(path, { ...options, accessToken });
        }
        catch (error) {
            if (!hasStatus(error, 401) || options.accessToken || !this.autoRefresh || !tokens?.refresh_token) {
                throw error;
            }
            // Another request or tab may already hold a newer token.
            const current = this.readTokens();
            if (current && current.access_token !== accessToken) {
                return this.request(path, { ...options, accessToken: current.access_token });
            }
            let session;
            try {
                session = await this.refreshSession();
            }
            catch (refreshError) {
                if (isRejected(refreshError))
                    this.clearSession();
                throw refreshError;
            }
            return this.request(path, { ...options, accessToken: session.tokens.access_token });
        }
    }
    /** Identifies whose data this client reads, so cached rows and queued writes never cross users. */
    get dataScope() {
        if (this.secretKey)
            return `${this.publishableKey}#admin`;
        const userID = parseUser(this.tokenStorage.getItem(this.userKey))?.id;
        return userID ? `${this.publishableKey}#${userID}` : this.publishableKey;
    }
    async dataRequest(path, options = {}) {
        // A secret key acts as the project's admin, so it replaces the signed-in user.
        if (this.secretKey)
            return this.request(path, { ...options, accessToken: this.secretKey });
        return this.storageRequest(path, options);
    }
    async request(path, options = {}) {
        const headers = {
            Accept: "application/json",
            "X-Baclet-Publishable-Key": this.publishableKey,
        };
        if (options.body !== undefined)
            headers["Content-Type"] = "application/json";
        if (options.accessToken)
            headers.Authorization = `Bearer ${options.accessToken}`;
        const response = await this.fetchImpl(`${this.apiUrl}${path}`, {
            method: options.method ?? "GET",
            headers,
            body: options.body === undefined ? undefined : JSON.stringify(options.body),
        });
        if (!response.ok)
            return this.throwResponseError(response);
        return parseResponse(response);
    }
    async throwResponseError(response) {
        let payload;
        try {
            payload = await response.json();
        }
        catch {
            payload = undefined;
        }
        const body = payload;
        const message = (typeof body?.detail === "string" && body.detail) ||
            (typeof body?.message === "string" && body.message) ||
            (typeof body?.title === "string" && body.title) ||
            `BACLET request failed with status ${response.status}`;
        throw new BacletError(message, response.status, payload);
    }
    readTokens() {
        const tokens = parseTokens(this.tokenStorage.getItem(this.tokensKey));
        if (!tokens)
            this.tokenStorage.removeItem(this.tokensKey);
        return tokens;
    }
    readTokenExpiry() {
        const value = Number(this.tokenStorage.getItem(this.expiresKey));
        return Number.isFinite(value) && value > 0 ? value : null;
    }
    writeSession(session) {
        const expiresAt = Date.now() + Math.max(0, session.tokens.expires_in) * 1000;
        this.tokenStorage.setItem(this.tokensKey, JSON.stringify(session.tokens));
        this.tokenStorage.setItem(this.userKey, JSON.stringify(session.user));
        this.tokenStorage.setItem(this.expiresKey, String(expiresAt));
        this.emit(session);
    }
    applySession(session) {
        this.clearStorageCache();
        this.writeSession(session);
    }
    clearSession() {
        this.tokenStorage.removeItem(this.tokensKey);
        this.tokenStorage.removeItem(this.userKey);
        this.tokenStorage.removeItem(this.expiresKey);
        this.clearStorageCache();
        this.emit(null);
    }
    clearStorageCache(bucket) {
        if (!bucket) {
            this.storageCache.clear();
            return;
        }
        for (const key of this.storageCache.keys()) {
            if (key.startsWith(`list${STORAGE_CACHE_SEPARATOR}${bucket}${STORAGE_CACHE_SEPARATOR}`) ||
                key.startsWith(`info${STORAGE_CACHE_SEPARATOR}${bucket}${STORAGE_CACHE_SEPARATOR}`) ||
                key.startsWith(`download${STORAGE_CACHE_SEPARATOR}${bucket}${STORAGE_CACHE_SEPARATOR}`)) {
                this.storageCache.delete(key);
            }
        }
    }
    emit(session) {
        for (const listener of this.listeners)
            listener(session);
    }
    tokensFromParams(params) {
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
    clearLocationFragment() {
        if (isBrowser()) {
            window.history.replaceState(null, document.title, window.location.pathname + window.location.search);
        }
    }
}
export function initializeBaclet(config, name = "DEFAULT") {
    const existing = bacletApps.get(name);
    if (existing) {
        if (existing.apiUrl !== normalizeAPIURL(config.apiUrl) ||
            existing.publishableKey !== config.publishableKey ||
            existing.storageBucket !== config.storageBucket?.trim() ||
            existing.secretKey !== config.secretKey) {
            throw new BacletError(`BACLET app "${name}" already exists with different credentials.`, 409);
        }
        return existing;
    }
    const client = new BacletClient(config);
    bacletApps.set(name, client);
    return client;
}
export function getBaclet(name = "DEFAULT") {
    const client = bacletApps.get(name);
    if (!client) {
        throw new BacletError(`No BACLET app named "${name}" has been initialized.`, 404);
    }
    return client;
}
export function getAuth(client = getBaclet()) {
    return client.auth;
}
export function createBacletClient(options) {
    return new BacletClient(options);
}
export function defineModel(model) {
    return model;
}
export function defineConfig(config) {
    return config;
}
export const Baclet = BacletClient;
export default BacletClient;
