import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import test from "node:test";
import { BacletClient, getAuth, getBaclet, initializeBaclet } from "../dist/index.js";
import { clearDatabaseCache, listPendingWrites } from "../dist/cache/index.js";
import { createFunction, FunctionError } from "../dist/functions/server.js";
import { getFunctions, httpsCallable } from "../dist/functions/index.js";
import {
  countPendingWrites, enableDatabasePersistence, equalTo, flushDatabaseWrites, get, getDatabase, limitToFirst, markRead, onPresence, onValue, onWriteRejected, orderByChild, push, query, remove, serverTimestamp, set, ref, update, where,
} from "../dist/database/index.js";

const publishableKey = "pb_11111111-1111-1111-1111-111111111111_abcdef1234567890";
const projectID = "11111111-1111-1111-1111-111111111111";
const apiUrl = "api.baclet.app";
const user = {
  id: "22222222-2222-2222-2222-222222222222",
  email: "user@example.com",
  display_name: "Example User",
  status: "active",
  prefs: "e30=",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};
const tokens = {
  access_token: "access-token",
  refresh_token: "refresh-token",
  expires_in: 3600,
  token_type: "Bearer",
};

function createStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

test("signUp stores the session and sends publishable key headers", async () => {
  const calls = [];
  const storage = createStorage();
  const client = new BacletClient({
    apiUrl,
    publishableKey,
    storage,
    fetch: async (url, init) => {
      calls.push({ url: String(url), init });
      return jsonResponse({ user, tokens }, 201);
    },
  });

  const session = await client.auth.signUp({ fullName: "Example User", email: user.email, password: "password123" });

  assert.equal(session.user.id, user.id);
  assert.equal(calls[0].url, `https://api.baclet.app/v1/auth/${projectID}/signup`);
  assert.equal(calls[0].init.headers["X-Baclet-Publishable-Key"], publishableKey);
  assert.equal(storage.getItem(`baclet:${projectID}:tokens`), JSON.stringify(tokens));
});

test("default fetch keeps the global receiver", async () => {
  const originalFetch = globalThis.fetch;
  let receiver;
  globalThis.fetch = function mockFetch() {
    receiver = this;
    return Promise.resolve(jsonResponse({ user }));
  };

  try {
    const client = new BacletClient({ apiUrl, publishableKey, storage: createStorage() });
    await client.auth.getUserByToken("access-token");
    assert.equal(receiver, globalThis);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("getSession reads the stored token and calls me", async () => {
  const storage = createStorage();
  storage.setItem(`baclet:${projectID}:tokens`, JSON.stringify(tokens));
  const calls = [];
  const client = new BacletClient({
    apiUrl,
    publishableKey,
    storage,
    fetch: async (url, init) => {
      calls.push({ url: String(url), init });
      return jsonResponse({ user });
    },
  });

  const session = await client.auth.getSession();

  assert.equal(session.user.email, user.email);
  assert.equal(calls[0].url, `https://api.baclet.app/v1/auth/${projectID}/me`);
  assert.equal(calls[0].init.headers.Authorization, "Bearer access-token");
});

test("getSession returns the cached user without another request", async () => {
  const calls = [];
  const storage = createStorage();
  const client = new BacletClient({
    apiUrl,
    publishableKey,
    storage,
    fetch: async (url, init) => {
      calls.push({ url: String(url), init });
      return jsonResponse({ user, tokens });
    },
  });

  await client.auth.signIn({ email: user.email, password: "password123" });
  calls.length = 0;

  const session = await client.auth.getSession();

  assert.equal(session.user.id, user.id);
  assert.equal(calls.length, 0);
});

test("getSession refreshes an expired cached token", async () => {
  const calls = [];
  const storage = createStorage();
  const shortTokens = { ...tokens, expires_in: 0 };
  const refreshedTokens = { ...tokens, access_token: "new-access-token", refresh_token: "new-refresh-token" };
  const client = new BacletClient({
    apiUrl,
    publishableKey,
    storage,
    fetch: async (url, init) => {
      const target = String(url);
      calls.push({ target, init });
      if (target.endsWith("/login")) return jsonResponse({ user, tokens: shortTokens });
      if (target.endsWith("/refresh")) return jsonResponse({ user, tokens: refreshedTokens });
      throw new Error(`Unexpected URL: ${target}`);
    },
  });

  await client.auth.signIn({ email: user.email, password: "password123" });
  calls.length = 0;

  const session = await client.auth.getSession();

  assert.equal(session.tokens.access_token, "new-access-token");
  assert.equal(calls.length, 1);
  assert.match(calls[0].target, /\/refresh$/);
});

test("storage.listPage caches repeated pages and invalidates after mutations", async () => {
  const calls = [];
  const storage = createStorage();
  storage.setItem(`baclet:${projectID}:tokens`, JSON.stringify(tokens));
  const object = {
    key: "images/avatar.png",
    size_bytes: 5,
    content_type: "image/png",
    visibility: "private",
  };
  const client = new BacletClient({
    apiUrl,
    publishableKey,
    storageBucket: "app-bucket",
    storage,
    fetch: async (url, init) => {
      const target = String(url);
      calls.push({ target, init });
      if (target.includes("/storage/objects/list")) {
        return jsonResponse({ objects: [object], next_cursor: object.key });
      }
      if (target.includes("/storage/objects") && init.method === "DELETE") {
        return jsonResponse({ ok: true });
      }
      throw new Error(`Unexpected URL: ${target}`);
    },
  });

  const first = await client.storage.listPage({ prefix: "images/", limit: 10 });
  const second = await client.storage.listPage({ prefix: "images/", limit: 10 });

  assert.equal(first.objects.length, 1);
  assert.equal(first.nextCursor, object.key);
  assert.equal(second.objects.length, 1);
  assert.equal(calls.filter((call) => call.target.includes("/storage/objects/list")).length, 1);

  await client.storage.remove({ key: object.key });
  await client.storage.listPage({ prefix: "images/", limit: 10 });

  assert.equal(calls.filter((call) => call.target.includes("/storage/objects/list")).length, 2);
});

test("storage.listPage sends a cursor and storage.download caches signed URLs", async () => {
  const calls = [];
  const storage = createStorage();
  storage.setItem(`baclet:${projectID}:tokens`, JSON.stringify(tokens));
  const client = new BacletClient({
    apiUrl,
    publishableKey,
    storageBucket: "app-bucket",
    storage,
    fetch: async (url, init) => {
      const target = String(url);
      calls.push({ target, init });
      if (target.includes("/storage/objects/list")) {
        return jsonResponse({ objects: [] });
      }
      return jsonResponse({
        url: "https://cdn.example/signed",
        method: "GET",
        expires_at: new Date(Date.now() + 900_000).toISOString(),
      });
    },
  });

  await client.storage.listPage({ prefix: "images/", cursor: "images/a.png", limit: 10 });
  assert.match(calls[0].target, /cursor=images%2Fa.png/);

  const first = await client.storage.download({ key: "images/avatar.png", expiresIn: 900 });
  const second = await client.storage.download({ key: "images/avatar.png", expiresIn: 900 });

  assert.equal(first.url, "https://cdn.example/signed");
  assert.equal(second.url, first.url);
  assert.equal(calls.filter((call) => call.target.includes("/storage/objects?")).length, 1);
});

test("signOut clears local session state", async () => {
  const storage = createStorage();
  storage.setItem(`baclet:${projectID}:tokens`, JSON.stringify(tokens));
  let logoutCalls = 0;
  const client = new BacletClient({
    apiUrl,
    publishableKey,
    storage,
    fetch: async (url) => {
      if (String(url).endsWith("/logout")) logoutCalls += 1;
      return jsonResponse({ message: "Signed out." });
    },
  });

  await client.auth.signOut();

  assert.equal(logoutCalls, 1);
  assert.equal(storage.getItem(`baclet:${projectID}:tokens`), null);
});

test("initializeBaclet registers a default app and getAuth returns its auth service", () => {
  const secretKey = `sk_${"a".repeat(43)}`;
  const app = initializeBaclet({ apiUrl, publishableKey, secretKey });

  assert.equal(getBaclet(), app);
  assert.equal(getAuth(), app.auth);
  assert.equal(app.apiUrl, "https://api.baclet.app");
  assert.equal(app.secretKey, secretKey);
  assert.throws(() => new BacletClient({ apiUrl, publishableKey, secretKey: "invalid" }));
  assert.throws(() => new BacletClient({ apiUrl: "", publishableKey }));
  assert.equal(new BacletClient({ apiUrl: "https://api.baclet.app/v1/", publishableKey }).apiUrl, "https://api.baclet.app");
});

test("storage.upload requests a signed upload and completes it", async () => {
  const calls = [];
  const storage = createStorage();
  storage.setItem(`baclet:${projectID}:tokens`, JSON.stringify(tokens));
  const client = new BacletClient({
    apiUrl,
    publishableKey,
    storageBucket: "app-bucket",
    storage,
    fetch: async (url, init) => {
      const target = String(url);
      calls.push({ target, init });
      if (target.endsWith("/storage/uploads")) {
        return jsonResponse({
          upload_url: "https://upload.example/presigned",
          method: "PUT",
          token: "upload-token",
          bucket: "app-bucket",
          key: "images/avatar.png",
          visibility: "private",
          expires_at: "2026-01-01T00:15:00Z",
        }, 201);
      }
      if (target === "https://upload.example/presigned") return new Response(null, { status: 200 });
      if (target.endsWith("/storage/uploads/complete")) {
        return jsonResponse({
          key: "images/avatar.png",
          size_bytes: 5,
          content_type: "image/png",
          visibility: "private",
        });
      }
      throw new Error(`Unexpected URL: ${target}`);
    },
  });

  const object = await client.storage.upload({
    key: "images/avatar.png",
    file: new Blob(["hello"], { type: "image/png" }),
    visibility: "private",
  });

  assert.equal(object.key, "images/avatar.png");
  assert.equal(calls.length, 3);
  assert.equal(calls[0].init.headers.Authorization, "Bearer access-token");
  assert.equal(calls[0].init.headers["X-Baclet-Publishable-Key"], publishableKey);
  assert.equal(calls[1].init.method, "PUT");
  assert.equal(JSON.parse(calls[2].init.body).token, "upload-token");
});

test("storage.download returns a signed URL and sends the user token", async () => {
  const calls = [];
  const storage = createStorage();
  storage.setItem(`baclet:${projectID}:tokens`, JSON.stringify(tokens));
  const client = new BacletClient({
    apiUrl,
    publishableKey,
    storageBucket: "app-bucket",
    storage,
    fetch: async (url, init) => {
      calls.push({ url: String(url), init });
      return jsonResponse({
        url: "https://cdn.example/signed",
        method: "GET",
        expires_at: "2026-01-01T00:15:00Z",
      });
    },
  });

  const signed = await client.storage.signedURL({ key: "images/avatar.png", expiresIn: 900 });

  assert.equal(signed, "https://cdn.example/signed");
  assert.match(calls[0].url, /bucket=app-bucket/);
  assert.match(calls[0].url, /expires_in=900/);
  assert.equal(calls[0].init.headers.Authorization, "Bearer access-token");
});

test("storage refreshes an expired access token and retries", async () => {
  const calls = [];
  const storage = createStorage();
  storage.setItem(`baclet:${projectID}:tokens`, JSON.stringify(tokens));
  const refreshedTokens = {
    access_token: "new-access-token",
    refresh_token: "new-refresh-token",
    expires_in: 3600,
    token_type: "Bearer",
  };
  const client = new BacletClient({
    apiUrl,
    publishableKey,
    storageBucket: "app-bucket",
    storage,
    fetch: async (url, init) => {
      const target = String(url);
      calls.push({ target, init });
      if (target.endsWith("/auth/" + projectID + "/refresh")) {
        return jsonResponse({ user, tokens: refreshedTokens });
      }
      if (target.includes("/storage/objects") && init.headers.Authorization === "Bearer access-token") {
        return jsonResponse({ title: "Unauthorized", status: 401, detail: "invalid or expired token" }, 401);
      }
      return jsonResponse({
        url: "https://cdn.example/signed",
        method: "GET",
        expires_at: "2026-01-01T00:15:00Z",
      });
    },
  });

  const signed = await client.storage.signedURL({ key: "images/avatar.png", expiresIn: 900 });

  assert.equal(signed, "https://cdn.example/signed");
  assert.equal(calls.length, 3);
  assert.equal(calls[0].init.headers.Authorization, "Bearer access-token");
  assert.equal(calls[1].target, `https://api.baclet.app/v1/auth/${projectID}/refresh`);
  assert.equal(JSON.parse(calls[1].init.body).refresh_token, "refresh-token");
  assert.equal(calls[2].init.headers.Authorization, "Bearer new-access-token");
  assert.equal(storage.getItem(`baclet:${projectID}:tokens`), JSON.stringify(refreshedTokens));
});

test("storage methods require a configured or explicit bucket", async () => {
  const client = new BacletClient({
    apiUrl,
    publishableKey,
    storage: createStorage(),
    fetch: async () => {
      throw new Error("Unexpected request");
    },
  });

  await assert.rejects(() => client.storage.list({}), /storage bucket is required/);
});

const secretKey = `sk_${"s".repeat(43)}`;

test("a secret key is sent for database calls only, ahead of any user session", async () => {
  const sent = [];
  const storage = createStorage();
  storage.setItem(`baclet:${projectID}:tokens`, JSON.stringify(tokens));
  const client = new BacletClient({
    apiUrl,
    publishableKey,
    secretKey,
    storageBucket: "app-bucket",
    storage,
    fetch: async (url, init) => {
      sent.push([new URL(String(url)), init.headers.Authorization]);
      return jsonResponse({ key: "1", objects: [] });
    },
  });
  await update(ref(getDatabase(client), "orders/1"), { status: "paid" });
  await client.storage.list({});

  assert.equal(sent[0][1], `Bearer ${secretKey}`);
  assert.equal(sent[1][1], "Bearer access-token");
  assert.ok(sent.every(([url]) => !url.href.includes(secretKey)));
});

test("a user's queued write is never replayed with the secret key", async () => {
  const adminCalls = [];
  const admin = new BacletClient({
    apiUrl, publishableKey, secretKey, storage: createStorage(),
    fetch: async (url, init) => { adminCalls.push(init.method); return jsonResponse({ key: "1" }); },
  });
  let userCalls = 0;
  const userClient = new BacletClient({
    apiUrl, publishableKey, storage: createStorage(),
    fetch: async () => { userCalls += 1; throw new TypeError("offline"); },
  });
  const userDatabase = getDatabase(userClient);
  getDatabase(admin);
  await update(ref(userDatabase, "orders/1"), { status: "paid" });
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(adminCalls.length, 0);
  assert.equal(userCalls, 2);
});

test("a failed secret key write throws instead of being queued", async () => {
  const client = new BacletClient({
    apiUrl, publishableKey, secretKey, storage: createStorage(),
    fetch: async () => { throw new TypeError("offline"); },
  });
  await assert.rejects(() => update(ref(getDatabase(client), "orders/1"), { status: "paid" }), /offline/);
});

test("onValue with a secret key does not share its rows with user clients", async () => {
  const admin = new BacletClient({
    apiUrl, publishableKey, secretKey, storage: createStorage(),
    fetch: async () => jsonResponse({ records: [{ key: "1", card: "private" }] }),
  });
  await new Promise((resolve, reject) => {
    const stop = onValue(ref(getDatabase(admin), "payments"), () => { setTimeout(() => { stop(); resolve(); }); }, reject);
  });
  const seen = [];
  const userClient = new BacletClient({
    apiUrl, publishableKey, storage: createStorage(),
    fetch: async () => jsonResponse({ detail: "locked" }, 403),
  });
  const stop = onValue(ref(getDatabase(userClient), "payments"), (snapshot) => seen.push(snapshot.val()), () => {});
  await new Promise((resolve) => setTimeout(resolve, 20));
  stop();
  assert.deepEqual(seen, []);
});

test("a secret key is refused in a browser", () => {
  globalThis.window = {};
  globalThis.document = {};
  try {
    assert.throws(() => new BacletClient({ apiUrl, publishableKey, secretKey }), /browser/);
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
});

const otherUser = { ...user, id: "33333333-3333-3333-3333-333333333333", email: "other@example.com" };

function signInFetch(account, onData) {
  return async (url, init) => {
    if (String(url).endsWith("/login")) {
      return jsonResponse({ user: account, tokens: { ...tokens, access_token: `token-${account.id}` } });
    }
    return onData(init, url);
  };
}

for (const storage of [null, undefined]) {
  test(`server clients keep their own sessions with storage: ${storage}`, async () => {
    const options = { apiUrl, publishableKey, storage, fetch: signInFetch(user, () => jsonResponse({})) };
    const first = new BacletClient(options);
    const second = new BacletClient(options);
    await first.auth.signIn({ email: user.email, password: "password" });

    assert.equal((await first.auth.getSession())?.user.id, user.id);
    assert.equal(await second.auth.getSession(), null);
  });
}

test("one user's cached rows are not shown to another user", async () => {
  const first = new BacletClient({
    apiUrl, publishableKey, storage: createStorage(),
    fetch: signInFetch(user, () => jsonResponse({ records: [{ key: "1", note: "first user's" }] })),
  });
  const second = new BacletClient({
    apiUrl, publishableKey, storage: createStorage(),
    fetch: signInFetch(otherUser, () => jsonResponse({ records: [] })),
  });
  await first.auth.signIn({ email: "a", password: "b" });
  await second.auth.signIn({ email: "a", password: "b" });
  await new Promise((resolve, reject) => {
    const stop = onValue(ref(getDatabase(first), "notes"), () => { setTimeout(() => { stop(); resolve(); }); }, reject);
  });
  const seen = [];
  const stop = onValue(ref(getDatabase(second), "notes"), (snapshot) => seen.push(snapshot.val()));
  await new Promise((resolve) => setTimeout(resolve, 20));
  stop();
  assert.ok(seen.length > 0);
  assert.ok(seen.every((value) => Object.keys(value).length === 0), JSON.stringify(seen));
});

test("one user's queued write is not sent as another user", async () => {
  const secondCalls = [];
  const first = new BacletClient({
    apiUrl, publishableKey, storage: createStorage(),
    fetch: signInFetch(user, () => { throw new TypeError("offline"); }),
  });
  const second = new BacletClient({
    apiUrl, publishableKey, storage: createStorage(),
    fetch: signInFetch(otherUser, (init) => { secondCalls.push(init.method); return jsonResponse({ key: "1" }); }),
  });
  await first.auth.signIn({ email: "a", password: "b" });
  await second.auth.signIn({ email: "a", password: "b" });
  const database = getDatabase(first);
  getDatabase(second);
  await update(ref(database, "notes/1"), { note: "mine" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(secondCalls, []);
});

test("a queued write waits for its own user after an account switch", async () => {
  clearDatabaseCache();
  let online = false;
  let account = user;
  const sent = [];
  const client = new BacletClient({
    apiUrl, publishableKey, storage: createStorage(),
    fetch: async (url, init) => {
      if (String(url).endsWith("/login")) return jsonResponse({ user: account, tokens: { ...tokens, access_token: `token-${account.id}` } });
      if (!online) throw new TypeError("offline");
      sent.push([init.headers.Authorization, JSON.parse(init.body).value.note]);
      return jsonResponse({ key: "1" });
    },
  });
  const database = getDatabase(client);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  await client.auth.signIn({ email: "a", password: "b" });
  await update(ref(database, "drafts/1"), { note: "from first" });
  await settle();
  account = otherUser;
  await client.auth.signIn({ email: "a", password: "b" });
  await update(ref(database, "drafts/2"), { note: "from second" });
  await settle();
  online = true;
  flushDatabaseWrites(client);
  await settle();
  assert.deepEqual(sent, [[`Bearer token-${otherUser.id}`, "from second"]]);
  account = user;
  await client.auth.signIn({ email: "a", password: "b" });
  flushDatabaseWrites(client);
  await settle();
  assert.deepEqual(sent[1], [`Bearer token-${user.id}`, "from first"]);
});

function expiredStorage() {
  const storage = createStorage();
  storage.setItem(`baclet:${projectID}:tokens`, JSON.stringify(tokens));
  storage.setItem(`baclet:${projectID}:user`, JSON.stringify(user));
  storage.setItem(`baclet:${projectID}:expires_at`, String(Date.now() - 1000));
  return storage;
}

test("many callers share one token refresh", async () => {
  let refreshes = 0;
  const client = new BacletClient({
    apiUrl, publishableKey, storageBucket: "b", storage: expiredStorage(),
    fetch: async (url, init) => {
      if (String(url).endsWith("/refresh")) {
        refreshes += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return jsonResponse({ user, tokens: { ...tokens, access_token: "new", refresh_token: "new-refresh" } });
      }
      return init.headers.Authorization === "Bearer new" ? jsonResponse({ objects: [] }) : jsonResponse({}, 401);
    },
  });
  await Promise.all([client.auth.getSession(), client.auth.getSession(), client.storage.list({ prefix: "a" }), client.storage.list({ prefix: "b" })]);
  assert.equal(refreshes, 1);
});

for (const [name, fail] of [
  ["offline", () => { throw new TypeError("offline"); }],
  ["when the server is busy", () => jsonResponse({ detail: "busy" }, 429)],
]) {
  test(`users stay signed in ${name}`, async () => {
    const storage = expiredStorage();
    const client = new BacletClient({ apiUrl, publishableKey, storage, fetch: async () => fail() });
    assert.equal((await client.auth.getSession())?.user.id, user.id);
    assert.ok(storage.getItem(`baclet:${projectID}:tokens`));
  });
}

test("a rejected session signs the user out", async () => {
  const client = new BacletClient({ apiUrl, publishableKey, storage: expiredStorage(), fetch: async () => jsonResponse({}, 401) });
  assert.equal(await client.auth.getSession(), null);
});

test("onAuthStateChanged reports the current state once", async () => {
  const client = new BacletClient({ apiUrl, publishableKey, storage: createStorage(), fetch: async () => jsonResponse({}) });
  const seen = [];
  client.auth.onAuthStateChanged((session) => seen.push(session));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(seen, [null]);
});

test("provider sign-in swaps a one-time code using the saved verifier", async () => {
  const calls = [];
  const client = new BacletClient({
    apiUrl, publishableKey, storage: createStorage(),
    fetch: async (url, init) => {
      calls.push([new URL(String(url)), init]);
      return String(url).includes("/providers/") ? jsonResponse({ url: "https://github.com/login" }) : jsonResponse({ user, tokens });
    },
  });
  assert.equal(await client.auth.signInWithProvider("github", { redirectTo: "com.example.shop://callback" }), "https://github.com/login");
  const challenge = calls[0][0].searchParams.get("code_challenge");
  assert.equal(calls[0][0].pathname, `/v1/auth/${projectID}/providers/github/url`);
  const session = await client.auth.handleOAuthRedirect("com.example.shop://callback#auth=success&code=one-time&provider=github");
  const body = JSON.parse(calls[1][1].body);
  assert.equal(session.user.id, user.id);
  assert.equal(body.code, "one-time");
  assert.equal(createHash("sha256").update(body.code_verifier).digest("base64url"), challenge);
  await assert.rejects(() => client.auth.handleOAuthRedirect("com.example.shop://callback#auth=success&code=replayed"), /somewhere else/);
  await assert.rejects(() => client.auth.handleOAuthRedirect("https://x.example/#auth=error&reason=account_exists"), /already exists/);
});

test("get reads every page and treats a missing row as empty", async () => {
  const client = new BacletClient({
    apiUrl, publishableKey, storage: createStorage(),
    fetch: async (url) => {
      const { pathname, searchParams } = new URL(String(url));
      if (!pathname.endsWith("/rows")) return jsonResponse({ detail: "record not found" }, 404);
      const offset = Number(searchParams.get("offset"));
      const count = Math.min(1000, 2300 - offset);
      return jsonResponse({ records: Array.from({ length: count }, (_, i) => ({ key: `k${offset + i}` })) });
    },
  });
  const database = getDatabase(client);
  assert.equal(Object.keys((await get(ref(database, "items"))).val()).length, 2300);
  const missing = await get(ref(database, "items/nope"));
  assert.equal(missing.exists(), false);
});

/** A server that speaks to every shared connection. Other requests go to `answer`. */
function fakeStreams(answer = async () => jsonResponse({ records: [] })) {
  const sources = [];
  const fetch = async (url, init) => {
    if (!String(url).endsWith("/live")) return answer(url, init);
    if (fetch.down) throw new TypeError("offline");
    const source = { ...JSON.parse(init.body), headers: init.headers, closed: false };
    init.signal.addEventListener("abort", () => { source.closed = true; });
    const body = new ReadableStream({ start(controller) { source.controller = controller; } });
    source.write = (text) => source.controller.enqueue(new TextEncoder().encode(text));
    source.send = (name, message, id = source.follow[0].id) => source.write(`event: ${name}\ndata: ${JSON.stringify({ id, ...message })}\n\n`);
    source.rows = (rows, hash = "h", id) => source.send("rows", { rows, hash }, id);
    source.end = () => source.controller.close();
    sources.push(source);
    return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
  };
  return { sources, fetch };
}
const opened = () => new Promise((resolve) => setTimeout(resolve, 60));

test("onValue has one shape, and streams again after its token expires", async () => {
  const { sources, fetch } = fakeStreams();
  const client = new BacletClient({ apiUrl, publishableKey, storage: createStorage(), fetch });
  const seen = [];
  const stop = onValue(ref(getDatabase(client), "stream_items"), (snapshot) => seen.push(snapshot.val()));
  await opened();
  sources[0].rows([{ key: "a", n: 1 }], "one");
  await settle();
  assert.deepEqual(seen.at(-1), { a: { key: "a", n: 1 } });
  sources[0].end();
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal(sources.length, 2);
  assert.equal(sources[1].follow[0].have, "one", "it says what it has");
  assert.equal(sources[1].connection, sources[0].connection);
  sources[1].send("same", {});
  await settle();
  const before = seen.length;
  sources[1].send("changes", { hash: "two", changes: { set: [{ key: "a", n: 2 }], at: [0], remove: [] } });
  await settle();
  assert.equal(seen.at(-1).a.n, 2);
  assert.equal(seen.length, before + 1, "what was there already is not shown again");
  stop();
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.ok(sources[1].closed);
});

test("everything an app follows shares one connection", async () => {
  clearDatabaseCache();
  const { sources, fetch } = fakeStreams();
  const client = new BacletClient({ apiUrl, publishableKey, storage: createStorage(), fetch });
  const database = getDatabase(client);
  const seen = {};
  const stops = [];
  const watch = (name, target) => stops.push(onValue(target, (snapshot) => { seen[name] = snapshot.list().map((row) => row.key).join(""); }));
  for (let i = 0; i < 20; i += 1) watch(`q${i}`, query(ref(database, "shared"), limitToFirst(i + 1)));
  watch("twin", query(ref(database, "shared"), limitToFirst(1)));
  const presence = onPresence(ref(database, "shared/a"), (people) => { seen.people = people.length; });
  await opened();
  assert.equal(sources.length, 1);
  assert.equal(sources[0].follow.length, 21, "equal lists are followed once");
  assert.ok(sources[0].follow.some((one) => one.kind === "presence"));
  sources[0].follow.forEach((one) => (one.kind === "presence" ? sources[0].send("presence", { people: [{}, {}] }, one.id) : sources[0].rows([{ key: `n${one.limit}` }], `h${one.limit}`, one.id)));
  await settle();
  assert.equal(seen.q0, "n1");
  assert.equal(seen.twin, "n1");
  assert.equal(seen.q19, "n20");
  assert.equal(seen.people, 2);

  // One more list opens a new connection first, and only then lets go of the old one.
  watch("late", ref(database, "late"));
  await opened();
  assert.equal(sources.length, 2);
  assert.ok(!sources[0].closed);
  assert.equal(sources[1].follow.find((one) => one.limit === 5).have, "h5");
  sources[1].write(": ping\n\n");
  await settle();
  assert.ok(sources[0].closed);
  sources[1].rows([{ key: "z" }], "z", sources[1].follow.at(-1).id);
  await settle();
  assert.equal(seen.late, "z");
  // Somebody who joins later gets the rows at once.
  watch("joined", ref(database, "late"));
  await settle();
  assert.equal(seen.joined, "z");
  assert.equal(sources.length, 2);
  for (const stop of stops) stop();
  presence.stop();
});

test("a refused list says so once, and does not disturb the others", async () => {
  clearDatabaseCache();
  const { sources, fetch } = fakeStreams();
  const client = new BacletClient({ apiUrl, publishableKey, storage: createStorage(), fetch });
  const errors = [];
  let rows = 0;
  const stop = onValue(ref(getDatabase(client), "locked_rows"), () => assert.fail("no rows"), (error) => errors.push(error));
  const other = onValue(ref(getDatabase(client), "open_rows"), () => { rows += 1; });
  await opened();
  const [locked, open] = sources[0].follow;
  for (let i = 0; i < 3; i += 1) sources[0].send("refused", { status: 403, detail: "No rule" }, locked.id);
  sources[0].rows([], "h", open.id);
  await settle();
  assert.equal(errors.length, 1);
  assert.equal(errors[0].status, 403);
  assert.equal(rows, 1);
  stop();
  other();
});

test("another person signing in starts anew, without the last one's rows", async () => {
  clearDatabaseCache();
  const session = (id) => ({ user: { id, display_name: id }, tokens: { access_token: `t-${id}`, refresh_token: "r", expires_in: 900, token_type: "Bearer" } });
  let next = "ada";
  const { sources, fetch } = fakeStreams(async () => jsonResponse(session(next)));
  const client = new BacletClient({ apiUrl, publishableKey, storage: createStorage(), fetch });
  await client.auth.signIn({ email: "a", password: "b" });
  const stop = onValue(ref(getDatabase(client), "own_rows"), () => {});
  await opened();
  assert.equal(sources[0].headers.Authorization, "Bearer t-ada");
  sources[0].rows([{ key: "1" }], "ada-rows");
  await settle();
  next = "eve";
  await client.auth.signIn({ email: "e", password: "b" });
  assert.ok(sources[0].closed, "nothing more of Ada's arrives");
  await opened();
  assert.equal(sources[1].headers.Authorization, "Bearer t-eve");
  assert.equal(sources[1].follow[0].have, undefined);
  stop();
});

test("functions: the client calls by name and the server verifies the signature", async () => {
  const secret = "fn_secret";
  const sign = (body, at = Math.floor(Date.now() / 1000)) => `t=${at},v1=${createHmac("sha256", secret).update(`${at}.${body}`).digest("hex")}`;
  const greet = createFunction(secret, (data, context) => {
    if (!data.name) throw new FunctionError("name is required", 422);
    return { hello: data.name, by: context.user?.id ?? null };
  });
  const send = (body, signature) => greet(new Request("https://shop.example/api/greet", { method: "POST", body, headers: { "x-baclet-signature": signature } }));
  const body = JSON.stringify({ data: { name: "Ada" }, context: { user: { id: "u1" } } });
  assert.deepEqual(await (await send(body, sign(body))).json(), { hello: "Ada", by: "u1" });
  assert.equal((await send(body.replace("Ada", "Eve"), sign(body))).status, 401);
  assert.equal((await send(body, sign(body, 1000))).status, 401);
  const empty = JSON.stringify({ data: {}, context: { user: null } });
  const refused = await send(empty, sign(empty));
  assert.equal(refused.status, 422);
  assert.deepEqual(await refused.json(), { error: "name is required" });

  let sent;
  const client = new BacletClient({
    apiUrl, publishableKey, secretKey, storage: createStorage(),
    fetch: async (url, init) => { sent = [new URL(String(url)).pathname, init.headers.Authorization, init.body]; return jsonResponse({ result: { ok: true } }); },
  });
  assert.deepEqual(await httpsCallable(getFunctions(client), "greet")({ name: "Ada" }), { data: { ok: true } });
  assert.deepEqual(sent, [`/v1/projects/${projectID}/functions/greet`, `Bearer ${secretKey}`, '{"data":{"name":"Ada"}}']);
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

test("where filters and orderByChild sorts, together", async () => {
  let sent;
  const client = new BacletClient({
    apiUrl, publishableKey, storage: createStorage(),
    fetch: async (url) => { sent = new URL(String(url)).searchParams; return jsonResponse({ records: [{ key: "20" }, { key: "3" }] }); },
  });
  const messages = ref(getDatabase(client), "messages");
  const snapshot = await get(query(messages, where("chatId", "==", "c1"), where("n", ">", 2), orderByChild("createdAt", "desc"), limitToFirst(50)));
  assert.equal(sent.get("where"), '[["chatId","==","c1"],["n",">",2]]');
  assert.equal(sent.get("orderBy"), "createdAt");
  assert.equal(sent.get("desc"), "true");
  assert.equal(sent.get("limit"), "50");
  // Number-like keys must not change the order.
  assert.deepEqual(snapshot.list().map((row) => row.key), ["20", "3"]);
  await assert.rejects(() => get(query(messages, where("chatId", "==", undefined))), /undefined/);
  await get(query(messages, orderByChild("slug"), equalTo("a")));
  assert.equal(sent.get("where"), null);
  assert.equal(sent.get("equalTo"), "a");
});

test("onValue applies only the changed rows", async () => {
  clearDatabaseCache();
  const { sources, fetch } = fakeStreams();
  const client = new BacletClient({ apiUrl, publishableKey, storage: createStorage(), fetch });
  let rows;
  const stop = onValue(query(ref(getDatabase(client), "chat_rows"), orderByChild("n", "desc"), limitToFirst(3)), (snapshot) => {
    snapshot.list().reverse(); // must not disturb later changes
    rows = snapshot.list().map((row) => row.key + row.body);
  });
  await opened();
  sources[0].rows([{ key: "c", body: 1 }, { key: "b", body: 1 }, { key: "a", body: 1 }]);
  sources[0].send("changes", { hash: "2", changes: { set: [{ key: "d", body: 1 }], at: [0], remove: ["a"] } });
  await settle();
  assert.deepEqual(rows, ["d1", "c1", "b1"]);
  // An edited row that moves, a new one, and a removed one at once.
  sources[0].send("changes", { hash: "3", changes: { set: [{ key: "b", body: 2 }, { key: "e", body: 1 }], at: [0, 2], remove: ["c"] } });
  await settle();
  assert.deepEqual(rows, ["b2", "d1", "e1"]);
  stop();
});

test("onPresence shows people, sends typing sparingly and stops it by itself", async () => {
  const typing = [];
  const { sources, fetch } = fakeStreams(async (url, init) => { typing.push([new URL(String(url)).pathname, JSON.parse(init.body)]); return jsonResponse({ key: "x" }); });
  const client = new BacletClient({ apiUrl, publishableKey, storage: createStorage(), fetch });
  const chat = ref(getDatabase(client), "chats/c1");
  let people;
  const presence = onPresence(chat, (next) => { people = next; });
  await opened();
  sources[0].send("presence", { people: [{ userId: "u2", online: true, typing: false }] });
  await settle();
  assert.deepEqual(people, [{ userId: "u2", online: true, typing: false }]);
  for (let i = 0; i < 20; i += 1) presence.setTyping(true);
  presence.setTyping(false);
  presence.setTyping(false);
  await settle();
  assert.deepEqual(typing.map(([, body]) => body.typing), [true, false]);
  presence.stop();
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.ok(sources[0].closed);
  await markRead(chat);
  assert.deepEqual(typing.at(-1), [`/v1/projects/${projectID}/database/rows/c1/read`, { path: "chats" }]);
  assert.throws(() => onPresence(ref(getDatabase(client), "chats"), () => {}), /keyed/);
});

test("rows written offline are created once the connection returns", async () => {
  clearDatabaseCache();
  let online = false;
  const sent = [];
  const client = new BacletClient({
    apiUrl, publishableKey, storage: createStorage(),
    fetch: async (url, init) => {
      if (!online) throw new TypeError("offline");
      const body = JSON.parse(init.body);
      sent.push([init.method, body.value]);
      return init.method === "PATCH" ? jsonResponse({ detail: "record not found" }, 404) : jsonResponse({ key: body.key }, 201);
    },
  });
  const messages = ref(getDatabase(client), "offline_messages");
  await push(messages, { body: "one" });
  await set(ref(getDatabase(client), "offline_messages/k2"), { body: "two" });
  await settle();
  online = true;
  flushDatabaseWrites(client);
  await settle();
  await settle();
  assert.deepEqual(sent, [["POST", { body: "one" }], ["PATCH", { body: "two" }], ["POST", { body: "two" }]]);
  assert.equal(listPendingWrites().length, 0);
});

/** A pretend server with one table, that can be offline or refuse things. */
async function shop(rows, answer = () => null) {
  clearDatabaseCache();
  const server = { online: true, calls: [], rows };
  const client = new BacletClient({
    apiUrl, publishableKey, storage: createStorage(),
    fetch: signInFetch(user, (init, url) => {
      if (!server.online) throw new TypeError("offline");
      if (String(url).endsWith("/live")) return jsonResponse({}, 404);
      const special = answer(init, url, server);
      if (special) return special;
      if ((init.method ?? "GET") === "GET") return jsonResponse({ records: server.rows });
      const body = JSON.parse(init.body);
      server.calls.push([init.method, String(url).split("/rows")[1], body.value]);
      return jsonResponse({ key: body.key ?? "1" });
    }),
  });
  await client.auth.signIn({ email: "a", password: "b" });
  return { server, client, db: getDatabase(client) };
}

/** Follows a query. `last()` is what the app shows now. */
async function follow(reference) {
  const seen = [];
  const stop = onValue(reference, (snapshot) => seen.push(snapshot), () => {});
  await settle();
  return { seen, stop, last: () => seen.at(-1), names: () => seen.at(-1).list().map((row) => row.name) };
}

test("changes made offline show at once in sorted, filtered and limited lists", async () => {
  const { server, db } = await shop([
    { key: "a", name: "Apple", price: 1, kind: "fruit", createdAt: "2026-01-03T00:00:00+00:00" },
    { key: "b", name: "Bread", price: 5, kind: "fruit", createdAt: "2026-01-02T00:00:00+00:00" },
    { key: "c", name: "Corn", price: 9, kind: "fruit", createdAt: "2026-01-01T00:00:00+00:00" },
  ]);
  const newest = await follow(query(ref(db, "goods"), where("kind", "==", "fruit"), orderByChild("createdAt", "desc"), limitToFirst(3)));
  assert.deepEqual(newest.names(), ["Apple", "Bread", "Corn"]);
  assert.equal(newest.last().hasPendingWrites, false);
  server.online = false;
  const { key } = await push(ref(db, "goods"), { name: "Date", kind: "fruit", price: 3, createdAt: serverTimestamp() });
  assert.deepEqual(newest.names(), ["Date", "Apple", "Bread"]);
  assert.equal(newest.last().hasPendingWrites, true);
  assert.equal(newest.last().list()[0].ownerId, user.id);
  await push(ref(db, "goods"), { name: "Saw", kind: "tool" });
  await push(ref(db, "goods"), { name: "Egg", kind: "fruit" }); // createdAt comes from the database later
  assert.deepEqual(newest.names(), ["Egg", "Date", "Apple"]);
  await remove(ref(db, "goods/a"));
  await update(ref(db, `goods/${key}`), { name: "Dates" });
  assert.deepEqual(newest.names(), ["Egg", "Dates", "Bread"]);
  await update(ref(db, "goods/b"), { kind: "bakery" });
  assert.deepEqual(newest.names(), ["Egg", "Dates", "Corn"]);
  assert.equal(countPendingWrites(db), 6);
  newest.stop();
});

test("a refused offline change is reported, taken back and kept", async () => {
  let locked = true;
  const { server, client, db } = await shop([{ key: "a", name: "Apple" }], (init) => {
    if (init.method === "PATCH" && locked) return jsonResponse({ detail: "record not found" }, 404);
    return null;
  });
  const list = await follow(ref(db, "goods"));
  server.online = false;
  await update(ref(db, "goods/a"), { name: "Mine" });
  assert.deepEqual(list.names(), ["Mine"]);
  const refused = [];
  const stop = onWriteRejected(db, (write) => refused.push(write));
  server.online = true;
  flushDatabaseWrites(client);
  await settle();
  assert.deepEqual(list.names(), ["Apple"]);
  assert.equal(countPendingWrites(db), 0);
  assert.equal(refused.length, 1);
  assert.deepEqual([refused[0].type, refused[0].path, refused[0].value, refused[0].error.status], ["update", "goods/a", { name: "Mine" }, 404]);
  stop();

  // Somebody who listens later still hears of it, and can try again.
  const later = [];
  const stopLater = onWriteRejected(db, (write) => later.push(write));
  await settle();
  assert.equal(later.length, 1);
  locked = false;
  later[0].retry({ name: "Mine again" });
  assert.deepEqual(list.names(), ["Mine again"]);
  await settle();
  assert.deepEqual(server.calls, [["PATCH", "/a", { name: "Mine again" }]]);
  later[0].retry(); // It is gone, so this does nothing.
  await settle();
  assert.equal(server.calls.length, 1);
  stopLater();
  list.stop();
});

test("changes to a row that was refused are refused with it, and can be discarded", async () => {
  const { server, client, db } = await shop([], (init) => (init.method === "POST" ? jsonResponse({ detail: "not allowed" }, 403) : null));
  server.online = false;
  const { key } = await push(ref(db, "goods"), { name: "New" });
  await update(ref(db, `goods/${key}`), { name: "Newer" });
  await update(ref(db, "goods/other"), { name: "Fine" });
  const refused = [];
  const stop = onWriteRejected(db, (write) => { refused.push([write.type, write.error.message]); write.discard(); });
  server.online = true;
  flushDatabaseWrites(client);
  await settle();
  assert.deepEqual(refused, [["push", "not allowed"], ["update", "not allowed"]]);
  assert.deepEqual(server.calls, [["PATCH", "/other", { name: "Fine" }]]);
  stop();
  const again = [];
  onWriteRejected(db, (write) => again.push(write))();
  await settle();
  assert.equal(again.length, 0);
});

test("a server in trouble does not lose offline changes", async () => {
  let status = 503;
  const { server, client, db } = await shop([], (init) => (init.method === "POST" && status ? jsonResponse({ detail: "busy" }, status) : null));
  server.online = false;
  await push(ref(db, "goods"), { name: "One" });
  server.online = true;
  for (status of [503, 429, 500, 0]) {
    assert.equal(countPendingWrites(db), 1);
    flushDatabaseWrites(client);
    await settle();
  }
  assert.equal(countPendingWrites(db), 0);
  assert.equal(server.calls.length, 1);
});

test("an answer lost on the way does not make an error of a saved row", async () => {
  let exists = true;
  const { server, client, db } = await shop([], (init, url) => {
    if (init.method === "POST") return jsonResponse({ detail: "already exists" }, 409);
    if (String(url).includes("/rows/")) return exists ? jsonResponse({ record: { key: "x" } }) : jsonResponse({ detail: "record not found" }, 404);
    return null;
  });
  const refused = [];
  const stop = onWriteRejected(db, (write) => refused.push(write.error.status));
  for (const known of [true, false]) {
    exists = known;
    server.online = false;
    await push(ref(db, "goods"), { name: "Once" });
    server.online = true;
    flushDatabaseWrites(client);
    await settle();
    assert.equal(countPendingWrites(db), 0);
  }
  assert.deepEqual(refused, [409]); // Another row has the same unique value.
  stop();
});

test("changes to one row keep their order, and follow a key that the database chose", async () => {
  const { server, db } = await shop([], (init, url, { calls }) => {
    if (init.method !== "POST") return null;
    calls.push(["POST", "", JSON.parse(init.body).value]);
    return jsonResponse({ key: "7" }, 201);
  });
  server.online = false;
  const { key } = await push(ref(db, "goods"), { name: "One" });
  await update(ref(db, `goods/${key}`), { name: "Two" });
  server.online = true;
  await update(ref(db, `goods/${key}`), { name: "Three" });
  await settle();
  assert.deepEqual(server.calls.slice(0, 2), [["POST", "", { name: "One" }], ["PATCH", "/7", { name: "Two" }]]);
});

test("offline changes survive a restart", async () => {
  const saved = createStorage();
  const { server, db, client } = await shop([{ key: "a", name: "Apple" }]);
  enableDatabasePersistence(saved);
  server.online = false;
  await update(ref(db, "goods/a"), { name: "Pear" });
  await settle();
  const text = saved.getItem("baclet:database-cache:v1");
  assert.match(text, /Pear/);
  clearDatabaseCache(); // What closing the app does to the memory.
  saved.setItem("baclet:database-cache:v1", text);
  assert.equal(countPendingWrites(db), 0);
  server.online = true;
  getDatabase(client);
  enableDatabasePersistence(saved);
  flushDatabaseWrites(client);
  await settle();
  assert.deepEqual(server.calls, [["PATCH", "/a", { name: "Pear" }]]);
  enableDatabasePersistence(null);
  clearDatabaseCache();
});

test("people manage their own account", async () => {
  const calls = [];
  const client = new BacletClient({
    apiUrl, publishableKey, storage: createStorage(),
    fetch: signInFetch(user, (init, url) => {
      calls.push([init.method, new URL(String(url)).pathname.split("/").at(-1), init.body && JSON.parse(init.body)]);
      return jsonResponse(init.method === "PATCH" ? { user: { ...user, display_name: "New" } } : { message: "ok" });
    }),
  });
  await client.auth.signIn({ email: "a", password: "b" });
  const names = [];
  const stop = client.auth.onAuthStateChanged((session) => names.push(session?.user.display_name ?? null));
  await settle();
  assert.equal((await client.auth.updateProfile({ displayName: "New", avatarURL: null })).display_name, "New");
  assert.equal((await client.auth.getUser()).display_name, "New");
  await client.auth.changePassword("old", "new one");
  await client.auth.deleteAccount("new one");
  assert.equal(await client.auth.getSession(), null);
  assert.deepEqual(names.slice(-2), ["New", null]);
  assert.deepEqual(calls, [
    ["PATCH", "me", { display_name: "New", avatar_url: "" }],
    ["POST", "change-password", { current_password: "old", new_password: "new one" }],
    ["POST", "delete-account", { password: "new one" }],
  ]);
  stop();
});
