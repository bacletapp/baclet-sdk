import assert from "node:assert/strict";
import test from "node:test";
import { BacletClient, getAuth, getBaclet, initializeBaclet } from "../dist/index.js";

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
