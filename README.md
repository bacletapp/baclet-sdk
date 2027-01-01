# BACLET SDK

**Identity and user infrastructure for modern applications — in one typed, framework-agnostic client.**

`@baclet/sdk` is the official TypeScript/JavaScript client for BACLET. It gives your app a single, predictable interface for authentication, sessions, token refresh, OAuth redirects, and account recovery across browsers and server runtimes.

- **Typed by default** — complete TypeScript definitions ship with the package.
- **Framework agnostic** — use it with React, Next.js, Vue, Svelte, or plain JavaScript.
- **Session-aware** — access tokens, refresh tokens, and user state are managed for you.
- **Portable storage** — browser `localStorage` by default, in-memory fallback everywhere else.
- **Small surface area** — one client with `auth`, `database`, `storage`, `functions`, `push`, `realtime`, and `cache` subpaths.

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
| `secretKey` | `string` | `undefined` | Server-only admin key for database calls. It skips table access rules. The SDK throws if you use it in a browser. |
| `storage` | `StorageLike \| null` | `localStorage`, or memory | Custom key/value store. Pass `null` to keep the session in this client's own memory. |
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

### Profile, password and deleting the account

```ts
import { changePassword, deleteAccount, updateProfile } from "@baclet/sdk/auth";

await updateProfile(auth, { displayName: "Ada L.", avatarURL: photo });
await changePassword(auth, current, next); // signs out their other devices
await deleteAccount(auth, password); // app stores ask for this; delete their rows and files first
```

`user.role` is `"admin"` for the people that you made admin in the dashboard, under Auth → Users. They read and change every row of tables that have a rule, and every file.

### Google, Apple and other providers

Works with `google`, `apple`, `facebook`, `github`, `microsoft`, `twitter`, `yahoo` and `oidc`. Turn the provider on in the dashboard first, and add your address to Allowed redirect URLs.

```ts
import { handleOAuthRedirect, signInWithProvider } from "@baclet/sdk/auth";

// Sends the browser to the provider.
await signInWithProvider(auth, "github", {
  redirectTo: "https://shop.example.com/signed-in",
});

// On the page they return to
const session = await handleOAuthRedirect(auth);
```

`handleOAuthRedirect()` swaps the one-time code in the URL for a session, removes it from browser history and returns the session. It returns `null` when the URL holds no sign-in. If the provider reports an error, it throws a `BacletError` with the reason in `error.details.reason`.

To handle navigation yourself, use `getAuthorizationURL(auth, "github", { redirectTo })`. The page that finishes the sign-in must run in the same browser that asked for the URL. `signInWithGoogle()` still works and is the same as `signInWithProvider(auth, "google")`.

### Phone

```ts
import { sendPhoneCode, signInWithPhone } from "@baclet/sdk/auth";

await sendPhoneCode(auth, "+2348012345678");
const session = await signInWithPhone(auth, "+2348012345678", "123456");
```

Needs a Twilio Verify service, set up in the dashboard.

---

## Database

```ts
import {
  enableDatabasePersistence,
  equalTo,
  get,
  getDatabase,
  limitToFirst,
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
  limitToFirst(20),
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

Filter by any field with `where("category", "==", "shoes")` and sort by another with `orderByChild("price")`. The operators are `==`, `!=`, `>`, `>=`, `<`, `<=` and `in`. `snapshot.list()` returns the rows in query order.

To sort newest first, use `orderByChild("createdAt", "desc")`. `limitToFirst(20)` returns at most 20 rows. `limitToLast` is the older name for the same limit. `get()` on a missing row returns a snapshot whose `exists()` is `false`, and `set()` changes only the fields you pass when the row exists.

Call `enableDatabasePersistence()` to cache snapshots and queue writes while offline. It sends waiting writes in order when the connection returns, and lists show them at once with `snapshot.hasPendingWrites` set to `true`. Use `onWriteRejected(db, (write) => ...)` to hear when the server refuses one; it is kept until you call `write.retry()` or `write.discard()`. `countPendingWrites(db)` says how many still wait. Everything that an app follows with `onValue()` and `onPresence()` shares one connection, so follow as many lists as a screen needs. While there is no connection, the SDK asks every few seconds.

### Let only your server write

People can change an app on their own device, so it must not decide what an order costs or who is an admin. Say who writes with `writes`, on a table or on one field. `hidden` keeps a field from apps.

```ts
export const Order = defineModel({
  name: "orders",
  access: "private",
  fields: {
    items: { type: "json", required: true },
    couponCode: { type: "string", writes: "create" }, // once, when the row is added
    status: { type: "string", default: "new", writes: "server" }, // only your server and admins
    total: { type: "integer", writes: "server" },
    supplierCost: { type: "integer", writes: "server", hidden: true }, // apps never get it
  },
});

export const Product = defineModel({ name: "products", access: "public_read", writes: "server", fields: { name: { type: "string", required: true } } });
```

An app that writes a protected field gets a `403` that names it. Set these fields with the secret key, or in a function that your app calls.

### Change rows together, and only once

A batch makes all of its changes or none. `increment()` adds to what is in the database at that moment, and with `min` nothing happens if the result would be lower (status 412). The same `requestId` is done once, so a second tap or a retry can't charge twice.

```ts
import { increment, ref, writeBatch } from "@baclet/sdk/database";

const batch = writeBatch(db, { requestId: `order-${orderId}` });
batch.update(ref(db, `products/${id}`), { stock: increment(-1, { min: 0 }) });
const order = batch.push(ref(db, "orders"), { product: id });
batch.push(ref(db, "entries"), { order, amount: 6900 });
await batch.commit();
```

Use it for money, stock, bookings and points, on your server or in a function. Save amounts as whole kobo or cents. Give a model `permanent: true` and nobody can change or delete its rows, not even your server: use it for records of money.

### JSON columns

Send objects and lists as they are, and read them the same way. Don't call `JSON.stringify` first.

```ts
await push(ref(db, "orders"), { items: [{ name: "Rice", quantity: 2 }], address: { line1: "12 Allen Ave" } });
```

A string in a JSON column is read as JSON text, so code that still sends `JSON.stringify(value)` stores the same object. Text that is not valid JSON is refused with status 400. To store a single text, send `JSON.stringify("hello")`.

---

## Chat and shared rows

Give a table `access: "participants"` when a row belongs to several people. Only the people in its `participants` list can read it, also over live listeners. A second table can follow the first with `participantsFrom`.

```ts
export const Chat = defineModel({
  name: "chats",
  access: "participants",
  fields: { title: { type: "string" } },
});

export const Message = defineModel({
  name: "messages",
  access: "participants",
  participantsFrom: "chatId",
  fields: {
    chatId: { type: "uuid", reference: { model: "chats", onDelete: "cascade" } },
    body: { type: "text", required: true },
  },
});
```

Do not declare `participants`, `readBy`, `ownerId` or `createdAt`. Schema push adds them.

```ts
import {
  getDatabase, limitToFirst, markRead, onPresence, onValue, orderByChild, push, query, ref, where,
} from "@baclet/sdk/database";

const db = getDatabase(client);

// Whoever creates a chat is added as a participant.
const { key: chatId } = await push(ref(db, "chats"), { participants: [otherUserId] });

const newest = query(
  ref(db, "messages"),
  where("chatId", "==", chatId),
  orderByChild("createdAt", "desc"),
  limitToFirst(50),
);
const stop = onValue(newest, (snapshot) => render(snapshot.list().reverse()));

await push(ref(db, "messages"), { chatId, body: "Hello" });

// Read receipts: sets chat.readBy[yourId] to now, for every participant to see.
await markRead(ref(db, `chats/${chatId}`));

// Who else is online or typing.
const room = onPresence(ref(db, `chats/${chatId}`), (people) => showStatus(people));
input.oninput = () => room.setTyping(true);
room.stop();
```

- Always filter messages by their chat and set a limit.
- Only the creator of a chat can change its `participants`. Anyone can take themselves out.
- People can change and delete only their own messages.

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

## Functions

Call your own server code by name. You host the function, and BACLET checks the caller, signs the request and logs it.

```ts
import { getFunctions, httpsCallable } from "@baclet/sdk/functions";

const checkout = httpsCallable<{ orderId: string }, { reference: string }>(
  getFunctions(client),
  "checkout",
);
const { data } = await checkout({ orderId });
```

The function itself, for example in a Next.js route:

```ts
import { createFunction, FunctionError } from "@baclet/sdk/functions/server";

export const POST = createFunction(
  process.env.BACLET_FUNCTION_SECRET,
  async (data: { orderId: string }, { user }) => {
    if (!data.orderId) throw new FunctionError("orderId is required");
    return { reference: `${user!.id}-${data.orderId}` };
  },
);
```

Add the function's URL in the dashboard under Functions to get its signing secret. `createFunction()` refuses requests without a valid signature. On Express and other Node servers, use `handleFunction()` with the raw body.

---

## Push notifications

Android, iPhone and browsers, with the same code. Expo apps need Expo SDK 53 or later.

1. Add each app in the dashboard under Push:
   - **Android**: the package name. No Firebase account is needed.
   - **iPhone**: the bundle ID, the team ID, the key ID and the .p8 file of a key with Apple Push Notifications service. You need a paid Apple Developer account. Upload the key only in the dashboard, and never paste it into a chat.
   - **Browsers**: turn it on. There is nothing to enter.
2. For an Expo app, run `npx expo install expo-notifications` and add both plugins to `app.json`. Set `android.package` and `ios.bundleIdentifier` for the platforms you build.

```json
"plugins": ["expo-notifications", ["@baclet/sdk/expo", { "push": true }]]
```

For Android, the plugin reads `EXPO_PUBLIC_BACLET_API_URL` and `EXPO_PUBLIC_BACLET_PUBLISHABLE_KEY`. Do not set `android.googleServicesFile`. If only the iPhone app gets notifications, use `"push": "ios"`. Make a new build afterwards, because Expo Go cannot receive notifications.

3. Turn it on after sign-in, and each time the app starts:

```ts
import * as Notifications from "expo-notifications";
import { enablePush, getPush } from "@baclet/sdk/push";

const result = await enablePush(getPush(baclet), {
  notifications: Notifications,
  onOpen: ({ url }) => router.push(url), // "/" when the message has no url
  shouldShow: ({ url }) => url !== `/chats/${openChatId}`, // optional, while the app is open
});
if (!result.enabled) console.log(result.code, result.reason); // denied, signed_out, unsupported or needs_click
```

When `code` is `denied` and `canAskAgain` is `false`, the app cannot ask again. This is always so on an iPhone. Show a button that calls `Linking.openSettings()`.

### Websites

Copy the service worker to your public folder, and leave out `notifications`:

```bash
cp node_modules/@baclet/sdk/worker/baclet-push.js public/
```

```ts
button.onclick = () =>
  enablePush(getPush(baclet), {
    onOpen: ({ url }) => router.push(url),
    icon: "/icon.png", // optional
  });
```

Browsers ask only after a click, so the first call comes from a button. Without a click the result is `needs_click`. Also call it each time the site loads: when the person has agreed already, it needs no click. It works on https and on localhost. On an iPhone, people add the site to the Home Screen first and open it from there.

### Android: run in the background

Always include this step in an Android app. iPhones and browsers do not need it. Some phones, such as Tecno, Infinix and Xiaomi, stop apps to save battery, and then notifications do not show. Ask the person once to let the app run in the background, after `enablePush` returns `enabled: true`, and keep a "Notifications not arriving?" button in the app's settings:

```ts
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Alert, Linking, Platform } from "react-native";

const openSettings = () => void Linking.openSettings();

/** Asks once. Pass true when the person taps "Notifications not arriving?" in your settings. */
export async function askToRunInBackground(again = false) {
  if (Platform.OS !== "android") return;
  if (!again && (await AsyncStorage.getItem("askedBackground"))) return;
  await AsyncStorage.setItem("askedBackground", "yes");
  Alert.alert(
    "Get your notifications on time",
    "Some phones stop apps to save battery. Open settings, choose Battery, and let this app run in the background.",
    [{ text: "Not now", style: "cancel" }, { text: "Open settings", onPress: openSettings }],
  );
}
```

```ts
if (result.enabled) await askToRunInBackground();
```

It opens the app's page in the phone's settings, because only the person can change this. Do not ask at every start, and do not add the `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` permission: Google Play restricts it.

`signOut()` removes the phone before the session ends.

Send from your server or a function, with the secret key. An app can never send:

```ts
import { getPush, sendPush } from "@baclet/sdk/push";

await sendPush(getPush(admin), { to: userId, title: "On its way", body: "Arriving today", url: "/orders/42", data: { id: 42 } });
```

Or add a rule, which needs no server code, in the dashboard under Push:

```json
{ "when": "orders.created", "to": "participants", "title": "New order", "body": "{{customerName}} ordered for ₦{{total}}", "url": "/store" }
```

- `when` is a table and `created` or `updated`. `to` is `participants`, `owner` or a field that holds a user ID.
- For `updated`, `"changed": "status"` sends only when that field got another value. `"if": [{ "field": "status", "op": "==", "value": "ready" }]` adds conditions.
- Whoever made the change gets nothing.
- Only writes through the SDK or the data API start rules. Changes in the dashboard, through the MCP or with direct SQL do not.
- Google can read the text, so leave out passwords, codes and private details.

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

Every client without browser storage keeps its session in its own memory. On a server, create a new client per request if you sign users in: `initializeBaclet()` returns one shared client, so every request using it would share one session.

---

### Admin access from your server

Use the secret key for work no single user should do, such as marking an order as paid after a payment webhook. It reaches every row of every table, including locked ones, so check who is asking before you use it.

```ts
import { createBacletClient } from "@baclet/sdk";
import { getDatabase, ref, update } from "@baclet/sdk/database";

const admin = createBacletClient({
  apiUrl: process.env.BACLET_API_URL!,
  publishableKey: process.env.BACLET_PUBLISHABLE_KEY!,
  secretKey: process.env.BACLET_SECRET_KEY!,
  storage: null,
});

await update(ref(getDatabase(admin), `orders/${orderId}`), { status: "paid" });
```

- It works for database calls only. Storage and auth calls still use the signed-in user.
- Rows it creates have no owner unless you set `ownerId`, so users cannot see them in a `private` table.
- `onValue` polls instead of streaming.
- Failed writes throw; they are not queued.

---

## React Native

Import `initializeBaclet` from `@baclet/sdk/react-native`. Everything else comes from the same places as on the web.

```bash
npm install @baclet/sdk
npx expo install @react-native-async-storage/async-storage expo-crypto expo-web-browser
```

```ts
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getAuth, signInWithProvider } from "@baclet/sdk/auth";
import { initializeBaclet } from "@baclet/sdk/react-native";
import * as Crypto from "expo-crypto";
import * as WebBrowser from "expo-web-browser";

export const baclet = initializeBaclet({
  apiUrl: process.env.EXPO_PUBLIC_BACLET_API_URL!,
  publishableKey: process.env.EXPO_PUBLIC_BACLET_PUBLISHABLE_KEY!,
  storage: AsyncStorage, // keeps people signed in after a restart
  crypto: Crypto, // secure random numbers
  browser: WebBrowser, // sign-in pages of Google and others
});

// The person is signed in when this finishes.
await signInWithProvider(getAuth(baclet), "google", {
  redirectTo: "com.mycompany.shop://callback",
});
```

Set `scheme` in `app.json` to the part of `redirectTo` before `://`, and add the whole address to Allowed redirect URLs in the dashboard. Use a development build, not Expo Go. Needs Expo SDK 53 or React Native 0.79, or later.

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
  signInWithProvider,
  signInWithPhone,
  handleOAuthRedirect,
} from "@baclet/sdk/auth";
import { getDatabase, ref, onValue } from "@baclet/sdk/database";
import { getStorage, ref as storageRef, uploadBytes } from "@baclet/sdk/storage";
import { getFunctions, httpsCallable } from "@baclet/sdk/functions";
import { createFunction, FunctionError } from "@baclet/sdk/functions/server";
import { enablePush, getPush, sendPush } from "@baclet/sdk/push";
import { subscribeSnapshot } from "@baclet/sdk/realtime";
import { clearDatabaseCache, enableDatabasePersistence } from "@baclet/sdk/cache";
```

`Baclet` is an alias for `BacletClient`. The class is also the default export.

---

## Security notes

- Use `publishableKey` in client applications. It is designed to be public.
- Never put `secretKey` in browser code, a mobile app, a URL or version control. If it leaks, rotate it in the dashboard; the old key stops working at once.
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
