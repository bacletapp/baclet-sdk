# BACLET SDK

**Identity and user infrastructure for modern applications — in one typed, framework-agnostic client.**

`@baclet/sdk` is the official TypeScript/JavaScript client for BACLET. It gives your app a single, predictable interface for authentication, sessions, token refresh, OAuth redirects, and account recovery across browsers and server runtimes.

- **Typed by default** — complete TypeScript definitions ship with the package.
- **Framework agnostic** — use it with React, Next.js, Vue, Svelte, or plain JavaScript.
- **Session-aware** — access tokens, refresh tokens, and user state are managed for you.
- **Portable storage** — browser `localStorage` by default, in-memory fallback everywhere else.
- **Small surface area** — one client with `auth`, `database`, `storage`, `realtime`, and `cache` subpaths.

**Links:** [Website](https://baclet.app) · [GitHub](https://github.com/bacletapp/baclet-sdk) · [Issues](https://github.com/bacletapp/baclet-sdk/issues)

---

## Installation

```bash
npm install @baclet/sdk
```

Requires Node.js 18+ or a modern browser with `fetch` support.

### Where to get your keys

Open the dashboard, choose a workspace, then go to **Projects → your project → API Keys**. You can also use **API Keys** in the workspace sidebar and select **Manage keys** beside the project.

- **API URL** → use as `apiUrl`
- **Publishable key** → use as `publishableKey`; safe for client code
- **Secret key** → server-only; shown in full only when created or rotated
- **Storage bucket** → copy from **Storage** when the project has an active storage connection; use as `storageBucket`

---

## Quickstart

### 1. Initialize once

```ts
import { initializeBaclet } from "@baclet/sdk";
import { getAuth } from "@baclet/sdk/auth";

export const baclet = initializeBaclet({
  apiUrl: process.env.BACLET_API_URL!,
  publishableKey: process.env.BACLET_PUBLISHABLE_KEY!,
});

export const auth = getAuth(baclet);
```

`initializeBaclet()` is idempotent. Calling it again with the same name, credentials, and storage bucket returns the existing client. Calling it with different settings throws a `BacletError` with status `409`.

The client derives your project ID from the publishable key (`pb_<uuid>_...`), so there is no separate project ID to configure.

### 2. Sign a user in

```ts
import { signInWithEmailAndPassword } from "@baclet/sdk/auth";

const session = await signInWithEmailAndPassword(
  auth,
  "ada@example.com",
  "correct-horse-battery-staple",
);

console.log(session.user.display_name);
```

A successful sign-in persists the session and notifies every `onAuthStateChanged` listener.

### 3. Read the current session

```ts
import { getCurrentUser } from "@baclet/sdk/auth";

const user = await getCurrentUser(auth);

if (user) {
  console.log("Signed in as", user.email ?? user.id);
} else {
  console.log("No active session");
}
```

`auth.getSession()` validates the stored access token against `/me`. If the token is expired and `autoRefresh` is enabled, it refreshes the session automatically before giving up.

---

## Configuration

### `initializeBaclet(config, name?)`

Registers a named client in the SDK registry. Defaults to `"DEFAULT"`.

```ts
const baclet = initializeBaclet(config, "MARKETING_SITE");
const auth = getAuth(getBaclet("MARKETING_SITE"));
```

### `createBacletClient(options)`

Creates an isolated client without registering it. Useful for servers, tests, and multi-project processes.

```ts
import { createBacletClient } from "@baclet/sdk";

const baclet = createBacletClient({
  apiUrl: process.env.BACLET_API_URL!,
  publishableKey: process.env.BACLET_PUBLISHABLE_KEY!,
  storage: null,
  autoRefresh: false,
});
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `apiUrl` | `string` | required | Base BACLET API URL. `https://` is added when omitted; a trailing `/v1` is removed automatically. |
| `publishableKey` | `string` | required | Your project publishable key. Safe to use in browser bundles. |
| `storageBucket` | `string` | `undefined` | Default bucket for storage methods. Required unless a `bucket` is passed per call. |
| `secretKey` | `string` | `undefined` | Optional server-side key. Validated when provided; omit it from browser code. |
| `storage` | `StorageLike \| null` | `localStorage`, or memory | Custom key/value store. Pass `null` to force in-memory storage. |
| `autoRefresh` | `boolean` | `true` | Refresh the session automatically when `getSession()` sees an expired access token. |
| `fetch` | `typeof fetch` | `globalThis.fetch` | Custom fetch implementation for non-standard runtimes. |

A `StorageLike` object only needs `getItem`, `setItem`, and `removeItem`.

---

## Authentication

The preferred API is the `@baclet/sdk/auth` subpath. Every helper takes the `auth` instance from `getAuth()`. The same methods remain available on `auth` and directly on the client.

### Email and password

```ts
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
} from "@baclet/sdk/auth";

const session = await createUserWithEmailAndPassword(
  auth,
  "ada@example.com",
  "correct-horse-battery-staple",
  "Ada Lovelace",
);

await signInWithEmailAndPassword(
  auth,
  "ada@example.com",
  "correct-horse-battery-staple",
);
```

| Helper | Returns | Notes |
| --- | --- | --- |
| `createUserWithEmailAndPassword(auth, email, password, fullName?)` | `BacletSession` | Creates the account and signs it in immediately. |
| `signInWithEmailAndPassword(auth, email, password)` | `BacletSession` | Exchanges credentials for a session. |
| `signInAnonymously(auth)` | `BacletSession` | Creates a guest session. |
| `signOut(auth)` | `void` | Revokes the server-side session when possible, then clears local state. |
| `signOutWithTokens(auth, accessToken, refreshToken?)` | `{ message }` | Server-side sign-out for explicit tokens. |

### Account verification and recovery

```ts
import {
  forgotPassword,
  resendVerification,
  resetPassword,
  verifyEmail,
} from "@baclet/sdk/auth";

await resendVerification(auth, "ada@example.com");
await verifyEmail(auth, tokenFromEmail);

await forgotPassword(auth, "ada@example.com");
await resetPassword(auth, tokenFromEmail, "a-new-strong-password");
```

| Helper | Returns |
| --- | --- |
| `verifyEmail(auth, token)` | `{ message }` |
| `resendVerification(auth, email)` | `{ message }` |
| `forgotPassword(auth, email)` | `{ message }` |
| `resetPassword(auth, token, password)` | `{ message }` |

### Google sign-in

```ts
import { signInWithGoogle } from "@baclet/sdk/auth";

// Redirect the browser to Google and return the generated URL.
const url = await signInWithGoogle(auth, {
  redirectTo: window.location.origin + window.location.pathname,
});
```

On your callback page, or on app startup for a single-page app:

```ts
import { handleOAuthRedirect } from "@baclet/sdk/auth";

const session = await handleOAuthRedirect(auth);
```

`handleOAuthRedirect()` reads tokens from the URL fragment, clears the fragment from browser history, persists the session, and returns it. If the provider reports an error, it clears local session state and throws a `BacletError`.

Use `getGoogleAuthorizationURL()` when you want to handle navigation yourself:

```ts
import { getGoogleAuthorizationURL } from "@baclet/sdk/auth";

const url = await getGoogleAuthorizationURL(auth, {
  redirectTo: "/dashboard",
});
window.location.assign(url);
```

Pass `redirect: false` to `signInWithGoogle()` to receive the URL without navigating.

---

## Database

```ts
import {
  enableDatabasePersistence,
  equalTo,
  get,
  getDatabase,
  limitToLast,
  onValue,
  orderByChild,
  push,
  query,
  ref,
  runTransaction,
  serverTimestamp,
  set,
  startAfter,
  update,
} from "@baclet/sdk/database";

const db = getDatabase(client);
const products = query(
  ref(db, "products"),
  orderByChild("category"),
  equalTo("shoes"),
  limitToLast(20),
);

const snapshot = await get(products);
const unsubscribe = onValue(products, (next) => render(next.val()));

await push(ref(db, "products"), {
  name: "Desk lamp",
  price: 79,
  category: "lighting",
  createdAt: serverTimestamp(),
});

await update(ref(db, `products/${id}`), { price: 69 });

await runTransaction(ref(db, `products/${id}`), (current) => ({
  ...current,
  stock: Number(current?.stock ?? 0) - 1,
}));
```

Call `enableDatabasePersistence()` to cache snapshots and queue writes while offline. It replays pending writes when the browser reconnects. `onValue()` uses the server-sent event stream when available and falls back to polling otherwise.

---

## Storage

BACLET uses buckets as containers and object keys as paths inside each bucket. The bucket is not part of the key.

Initialize the client with the bucket shown in the BACLET dashboard:

```ts
import { initializeBaclet } from "@baclet/sdk";

const client = initializeBaclet({
  apiUrl: import.meta.env.VITE_BACLET_API_URL,
  publishableKey: import.meta.env.VITE_BACLET_PUBLISHABLE_KEY,
  storageBucket: import.meta.env.VITE_BACLET_STORAGE_BUCKET,
});
```

Then pass only object keys and prefixes to storage methods:

```ts
const object = await client.storage.upload({
  key: `users/${user.id}/avatar.png`,
  file: avatarFile,
  contentType: "image/png",
  visibility: "private",
});

const { url } = await client.storage.download({ key: object.key, expiresIn: 900 });

const objects = await client.storage.list({ prefix: `users/${user.id}/` });
await client.storage.remove({ key: object.key });
```

`upload()` requests a short-lived provider URL from BACLET, sends the file bytes directly to the provider, then records the object metadata. File bytes never pass through the BACLET API. You can pass `bucket` to an individual storage call to override the configured bucket.

Available methods: `upload()`, `download()`, `signedURL()`, `info()`, `list()`, `remove()`, `copy()`, and `move()`.

---

## Sessions and state

### Session methods

| Method | Returns | Notes |
| --- | --- | --- |
| `getSession()` | `BacletSession \| null` | Validates stored tokens; refreshes on `401` when enabled. |
| `refreshSession(refreshToken?)` | `BacletSession` | Uses the stored refresh token when none is passed. |
| `getUser()` | `BacletUser \| null` | Convenience wrapper around `getSession()`. |
| `getUserByToken(accessToken)` | `BacletUser` | Looks up a user for an explicitly supplied token. |
| `capabilities()` | `AuthCapabilities` | Returns enabled providers and auth setup status. |

### React example

```tsx
"use client";

import { useEffect, useState } from "react";
import { getAuth, type BacletSession } from "@baclet/sdk";

const auth = getAuth();

export function AuthBoundary() {
  const [session, setSession] = useState<BacletSession | null>(null);

  useEffect(() => {
    void auth.getSession().then(setSession);
    return auth.onAuthStateChanged(setSession);
  }, []);

  if (!session) return <SignInButton />;

  return <span>Welcome, {session.user.display_name}</span>;
}
```

`onAuthStateChanged()` returns an unsubscribe function. It emits on local session writes and clears.

### Server-side example

```ts
import { createBacletClient } from "@baclet/sdk";

const baclet = createBacletClient({
  apiUrl: process.env.BACLET_API_URL!,
  publishableKey: process.env.BACLET_PUBLISHABLE_KEY!,
  storage: null,
});

export async function getCurrentUser(accessToken: string) {
  return baclet.auth.getUserByToken(accessToken);
}
```

Passing `storage: null` prevents server processes from sharing session state through a global memory store.

---

## Errors

Every non-2xx response becomes a `BacletError` with a numeric `status` and the parsed response body in `details`.

```ts
import { BacletError } from "@baclet/sdk";
import { signInWithEmailAndPassword } from "@baclet/sdk/auth";

try {
  await signInWithEmailAndPassword(auth, email, password);
} catch (error) {
  if (error instanceof BacletError) {
    console.error(error.status, error.message, error.details);
  } else {
    throw error;
  }
}
```

Common statuses include `400` for invalid configuration or input, `401` for expired or missing credentials, `404` for an unregistered named client, and `409` for conflicting initialization.

---

## API surface

```ts
import Baclet, {
  BacletClient,
  BacletError,
  createBacletClient,
  getAuth,
  getBaclet,
  initializeBaclet,
} from "@baclet/sdk";

import type {
  AuthCapabilities,
  AuthStateListener,
  BacletClientOptions,
  BacletConfig,
  BacletSession,
  BacletTokens,
  BacletUser,
  BacletStorage,
  GoogleSignInOptions,
  SignInInput,
  SignUpInput,
  StorageDownload,
  StorageLike,
  StorageObject,
  StorageObjectInput,
  StorageUploadInput,
} from "@baclet/sdk";
```

```ts
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithGoogle,
  handleOAuthRedirect,
} from "@baclet/sdk/auth";
import { getDatabase, ref, onValue } from "@baclet/sdk/database";
import { getStorage, ref as storageRef, uploadBytes } from "@baclet/sdk/storage";
import { subscribeSnapshot } from "@baclet/sdk/realtime";
import { clearDatabaseCache, enableDatabasePersistence } from "@baclet/sdk/cache";
```

`Baclet` is an alias for `BacletClient`. The class is also the default export.

---

## Security notes

- Use `publishableKey` in client applications. It is designed to be public.
- Do not bundle `secretKey` into browser code.
- Sessions are stored under `baclet:<project-id>:tokens` and `baclet:<project-id>:user`.
- Provide a custom `storage` implementation when your environment needs encrypted, persisted, or scoped storage.
- Always call `handleOAuthRedirect()` before rendering protected UI on your OAuth callback route.

---

## Development

```bash
npm install
npm run build
npm run typecheck
npm test
```

`npm test` rebuilds `dist` before running the Node test suite.

---

## BACLET

BACLET is built for teams that want production-grade user infrastructure without assembling it from scratch. This SDK is the client layer: small, typed, and designed to stay out of your way as your application grows.
