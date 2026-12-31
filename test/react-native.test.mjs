import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import test from "node:test";

// Leave only what React Native has, before the SDK loads.
const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
define("window", globalThis);
define("navigator", { product: "ReactNative" });
for (const name of ["crypto", "URL", "URLSearchParams", "EventSource", "TextEncoder", "btoa", "localStorage"]) define(name, undefined);

class FakeXHR {
  static all = [];
  readyState = 0; status = 0; responseText = ""; headers = {};
  constructor() { FakeXHR.all.push(this); }
  open(method, url) { this.url = url; }
  setRequestHeader(name, value) { this.headers[name] = value; }
  send(body) { this.sent = body; this.incremental = Boolean(this.onprogress && this.onreadystatechange); }
  abort() { this.aborted = true; }
  receive(text) { this.status = 200; this.readyState = 3; this.responseText += text; this.onreadystatechange(); this.onprogress(); }
  end(status = 200) { this.status = status; this.readyState = 4; this.onreadystatechange(); }
}
define("XMLHttpRequest", FakeXHR);

const { initializeBaclet, openStream } = await import("../dist/react-native/index.js");
const { BacletClient, getAuth } = await import("../dist/index.js");
const auth = await import("../dist/auth/index.js");
const { getDatabase, limitToFirst, onValue, push, query, ref, where } = await import("../dist/database/index.js");

const project = "11111111-1111-1111-1111-111111111111";
const publishableKey = `pb_${project}_abcdef1234567890`;
const user = { id: "u1", display_name: "Ada", status: "active", created_at: "", updated_at: "" };
const session = (token) => ({ user, tokens: { access_token: token, refresh_token: `r-${token}`, expires_in: 3600, token_type: "Bearer" } });
// Not a Response, because Node builds that from the parts removed above.
const json = (body, status = 200) => ({ ok: status < 300, status, text: async () => JSON.stringify(body), json: async () => body });
const settle = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));
let random = 7;
const crypto = { getRandomValues: (array) => array.map((_, i) => { array[i] = (random = (random * 1103515245 + 12345) % 2147483648) >> 16; return array[i]; }) };
const phone = (saved = {}) => {
  const values = new Map(Object.entries(saved));
  return {
    values,
    getItem: async (key) => { await settle(5); return values.get(key) ?? null; },
    setItem: async (key, value) => { await settle(1); values.set(key, value); },
    removeItem: async (key) => { await settle(1); values.delete(key); },
  };
};
let app = 0;
function start({ storage = phone(), browser, answer, crypto: given = crypto }) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => answer(String(url), init);
  const client = initializeBaclet({ apiUrl: "api.baclet.app/v1/", publishableKey, storage, crypto: given, browser }, `app-${app += 1}`);
  globalThis.fetch = originalFetch;
  return client;
}

test("people stay signed in after the app restarts", async () => {
  const storage = phone();
  const first = start({ storage, answer: () => json(session("a")) });
  await getAuth(first).signIn({ email: "ada@example.com", password: "secret" });
  await settle(30);
  const second = start({ storage, answer: () => { throw new Error("no request is needed"); } });
  const seen = [];
  getAuth(second).onAuthStateChanged((value) => seen.push(value?.user.id ?? null));
  assert.equal((await getAuth(second).getSession()).tokens.access_token, "a");
  await settle();
  assert.deepEqual(seen, ["u1"]);
  await getAuth(start({ storage, answer: () => json({ message: "ok" }) })).signOut();
  await settle(30);
  assert.equal(storage.values.size, 0);
});

test("provider sign-in opens the browser, uses PKCE and signs in", async () => {
  let challenge; let opened;
  const browser = {
    openAuthSessionAsync: async (url, redirect) => {
      opened = [url, redirect];
      return { type: "success", url: "com.mycompany.shop://callback#auth=success&provider=google&code=one-time" };
    },
  };
  const client = start({
    browser,
    answer: (url, init) => {
      if (url.includes("/providers/google/url")) {
        const params = Object.fromEntries(url.split("?")[1].split("&").map((pair) => pair.split("=").map(decodeURIComponent)));
        assert.equal(params.redirect_to, "com.mycompany.shop://callback");
        challenge = params.code_challenge;
        return json({ url: "https://accounts.google.com/x" });
      }
      const body = JSON.parse(init.body);
      assert.equal(body.code, "one-time");
      assert.equal(createHash("sha256").update(body.code_verifier).digest("base64url"), challenge);
      return json(session("google"));
    },
  });
  await auth.signInWithProvider(getAuth(client), "google", { redirectTo: "com.mycompany.shop://callback" });
  assert.deepEqual(opened, ["https://accounts.google.com/x", "com.mycompany.shop://callback"]);
  assert.equal((await getAuth(client).getSession()).tokens.access_token, "google");
  await assert.rejects(() => auth.signInWithProvider(getAuth(client), "google"), /redirectTo/);
});

test("closing the sign-in page is reported as cancelled", async () => {
  const client = start({ browser: { openAuthSessionAsync: async () => ({ type: "cancel" }) }, answer: () => json({ url: "https://x" }) });
  await assert.rejects(
    () => auth.signInWithProvider(getAuth(client), "apple", { redirectTo: "a.b://c" }),
    (error) => error.details.reason === "access_denied",
  );
  const bare = start({ answer: () => json({ url: "https://x" }) });
  await assert.rejects(() => auth.signInWithProvider(getAuth(bare), "apple", { redirectTo: "a.b://c" }), /expo-web-browser/);
});

test("live rows arrive over one request, with the keys in headers", async () => {
  FakeXHR.all.length = 0;
  const storage = phone();
  const client = start({ storage, answer: () => json(session("tok-1")) });
  await getAuth(client).signIn({ email: "a", password: "b" });
  const seen = [];
  const stop = onValue(query(ref(getDatabase(client), "messages"), where("chatId", "==", "c 1"), limitToFirst(2)), (snapshot) => seen.push(snapshot.list().map((row) => row.key).join("")));
  await settle(60);
  const [request] = FakeXHR.all;
  assert.ok(request.incremental);
  assert.equal(request.headers.Authorization, "Bearer tok-1");
  assert.equal(request.headers["X-Baclet-Publishable-Key"], publishableKey);
  assert.ok(!request.url.includes("tok-1") && !request.url.includes(publishableKey));
  const asked = JSON.parse(request.sent);
  assert.equal(asked.follow[0].where, '[["chatId","==","c 1"]]');
  assert.equal(asked.follow[0].limit, 2);
  const id = JSON.stringify(asked.follow[0].id);
  // A message can arrive in pieces.
  request.receive(`event: rows\ndata: {"id":${id},"hash":"1","rows":[{"key":"a"}`);
  await settle();
  assert.deepEqual(seen, []);
  request.receive(`,{"key":"b"}]}\n\n: ping\n\nevent: changes\ndata: {"id":${id},"hash":"2","changes":{"set":[{"key":"c"}],"at":[0],"remove":["b"]}}\n\n`);
  await settle();
  assert.deepEqual(seen, ["ab", "ca"]);
  request.end();
  await settle(1100);
  assert.equal(FakeXHR.all.length, 2, "it connects again");
  assert.equal(JSON.parse(FakeXHR.all[1].sent).follow[0].have, "2");
  stop();
  await settle(400);
  assert.ok(FakeXHR.all[1].aborted);
});

test("a stream says once that it ended, and nothing after it is closed", () => {
  let errors = 0;
  const stream = openStream("https://x", {});
  stream.onerror = () => { errors += 1; };
  const request = FakeXHR.all.at(-1);
  request.end(500);
  request.onerror();
  assert.equal(errors, 1);
  const closed = openStream("https://x", {});
  closed.onerror = () => { errors += 1; };
  closed.addEventListener("snapshot", () => assert.fail("closed"));
  closed.close();
  FakeXHR.all.at(-1).receive("event: snapshot\ndata: []\n\n");
  FakeXHR.all.at(-1).end();
  assert.equal(errors, 1);
});

test("queued writes go out as soon as the server answers", async () => {
  let online = true;
  const sent = [];
  const client = start({
    answer: (url, init) => {
      if (url.includes("/login")) return json(session("w"));
      if (!online) throw new TypeError("Network request failed");
      const body = JSON.parse(init.body);
      sent.push(body.value.body);
      return json({ key: body.key }, 201);
    },
  });
  await getAuth(client).signIn({ email: "a", password: "b" });
  const messages = ref(getDatabase(client), "rn_messages");
  online = false;
  const { key } = await push(messages, { body: "one" });
  assert.match(key, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  await settle();
  online = true;
  await push(messages, { body: "two" });
  await settle();
  assert.deepEqual(sent, ["two", "one"]);
});

test("a secret key never works in an app", () => {
  assert.throws(() => new BacletClient({ apiUrl: "x.app", publishableKey, secretKey: `sk_${"a".repeat(43)}` }), /secret key/);
});

test("random numbers come from whatever function was passed", async () => {
  const answer = () => json({});
  const web = webcrypto;
  define("crypto", web);
  class Own { byte = 9; getRandomValues(array) { return array.fill(this.byte); } }
  for (const [name, given, check] of [
    ["the built-in object", web, (bytes) => bytes.some((byte) => byte !== 0)],
    ["the built-in function on its own", { getRandomValues: web.getRandomValues }, (bytes) => bytes.some((byte) => byte !== 0)],
    ["an object that needs itself", new Own(), (bytes) => bytes.every((byte) => byte === 9)],
    ["a wrapper", { getRandomValues: (array) => array.fill(3) }, (bytes) => bytes.every((byte) => byte === 3)],
  ]) {
    const client = start({ answer, crypto: given });
    assert.ok(check(client.platform.getRandomValues(new Uint8Array(32))), name);
  }
  define("crypto", undefined);
});
