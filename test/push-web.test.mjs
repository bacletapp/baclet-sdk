import assert from "node:assert/strict";
import test from "node:test";

// Leave what a browser has, before the SDK loads.
const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
const warnings = [];
console.warn = (...text) => warnings.push(text.join(" "));
const values = new Map();
const serviceWorker = new EventTarget();
let subscription = null;
let subscribed = 0;
const encode = (bytes) => Buffer.from(bytes).toString("base64url");
const makeSubscription = (key) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${subscribed += 1}`,
  options: { applicationServerKey: new Uint8Array(key).buffer },
  toJSON: () => ({ keys: { p256dh: "point", auth: "secret" } }),
  unsubscribe: async () => { subscription = null; return true; },
});
const registration = { active: {}, pushManager: {
  getSubscription: async () => subscription,
  subscribe: async ({ userVisibleOnly, applicationServerKey }) => { assert.equal(userVisibleOnly, true); return (subscription = makeSubscription(applicationServerKey)); },
} };
const registered = [];
Object.assign(serviceWorker, {
  register: async (path, { scope }) => { registered.push([path, scope]); if (path.includes("missing")) throw new TypeError("404"); return registration; },
  getRegistration: async () => registration,
});
const navigator = { userAgent: "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/143.0 Safari/537.36", serviceWorker, userActivation: { isActive: false } };
const cached = new Map();
define("window", globalThis);
define("document", {});
define("navigator", navigator);
define("isSecureContext", true);
define("PushManager", class {});
define("localStorage", { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) });
define("caches", { open: async () => ({ match: async (key) => cached.get(key), delete: async (key) => cached.delete(key) }) });
let answer = "granted";
define("Notification", { permission: "default", requestPermission: async () => (Notification.permission = answer) });

const { BacletClient } = await import("../dist/index.js");
const { enablePush, getPush } = await import("../dist/push/index.js");

const project = "11111111-1111-1111-1111-111111111111";
const publishableKey = `pb_${project}_abcdef1234567890`;
let serverKey = encode([4, 1, 2, 250]);
const requests = [];
let offline = false;
const client = new BacletClient({
  apiUrl: "api.baclet.app", publishableKey,
  fetch: async (url, init) => {
    if (offline) throw new TypeError("Failed to fetch");
    const path = new URL(url).pathname.replace(`/${project}`, "");
    requests.push({ path, method: init.method, body: init.body && JSON.parse(init.body) });
    const user = { id: "ada", display_name: "Ada", status: "active", created_at: "", updated_at: "" };
    if (path.endsWith("/login")) return Response.json({ user, tokens: { access_token: "a", refresh_token: "r", expires_in: 3600, token_type: "Bearer" } });
    if (path.endsWith("/me")) return Response.json({ user });
    if (path.endsWith("/push/web")) return Response.json({ public_key: serverKey });
    return Response.json({ message: "ok" });
  },
});
const devices = () => requests.filter((r) => r.path.endsWith("/push/devices"));
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
/** What the service worker sends to a page. */
const fromWorker = (data) =>
  new Promise((resolve) => {
    const event = new Event("message");
    Object.assign(event, { data, ports: [{ postMessage: resolve }] });
    serviceWorker.dispatchEvent(event);
  });
const message = (id, url = "/orders/1") => ({ id, title: "Hello", body: "Text", data: { url, id: 7 } });

test("a website turns on after a click, and each tap opens once", async () => {
  const opened = [];
  const options = { onOpen: (n) => opened.push(n), shouldShow: (n) => n.url !== "/chats/1" };
  assert.equal((await enablePush(getPush(client), options)).code, "signed_out");
  await client.auth.signIn({ email: "ada", password: "secret" });
  assert.equal((await enablePush(getPush(client), options)).code, "needs_click");
  assert.equal(Notification.permission, "default");

  navigator.userActivation.isActive = true;
  cached.set("/baclet-push/tap", Response.json({ at: Date.now(), message: message("m1") }));
  assert.deepEqual(await enablePush(getPush(client), options), { enabled: true });
  assert.deepEqual(registered, [["/baclet-push.js", "/baclet-push/"]]);
  assert.deepEqual(devices(), [{ path: "/v1/projects/push/devices", method: "POST", body: { platform: "web", token: "https://fcm.googleapis.com/fcm/send/1", keys: { p256dh: "point", auth: "secret" }, name: "Chrome on Windows" } }]);
  assert.deepEqual(opened, [{ title: "Hello", body: "Text", url: "/orders/1", data: { id: 7 } }]);
  assert.equal(cached.size, 0);

  navigator.userActivation.isActive = false;
  await enablePush(getPush(client), options); // each time the page loads
  assert.equal(devices().length, 1);
  assert.equal(await fromWorker({ baclet: "open", message: message("m1") }), true);
  assert.equal(await fromWorker({ baclet: "open", message: message("m2", "") }), true);
  assert.deepEqual(opened.map((n) => n.url), ["/orders/1", "/"]);
  assert.equal(await fromWorker({ baclet: "show", message: message("m3", "/chats/1") }), false);
  assert.equal(await fromWorker({ baclet: "show", message: message("m4") }), true);

  // An old tap is not opened days later.
  cached.set("/baclet-push/tap", Response.json({ at: Date.now() - 86_400_000, message: message("m5") }));
  await enablePush(getPush(client), options);
  assert.equal(opened.length, 2);
});

test("another key on the server makes a new subscription", async () => {
  serverKey = encode([4, 9, 9, 9]);
  await enablePush(getPush(client), {});
  assert.equal(devices().at(-1).body.token, "https://fcm.googleapis.com/fcm/send/2");
});

test("sign-out removes the browser, also without a connection", async () => {
  requests.length = 0;
  await client.auth.signOut();
  assert.deepEqual(requests.map((r) => r.method + r.path), ["DELETE/v1/projects/push/devices", "POST/v1/auth/logout"]);
  assert.equal(requests[0].body.token, "https://fcm.googleapis.com/fcm/send/2");
  await settle();
  assert.ok(subscription); // The next person here uses it.

  await client.auth.signIn({ email: "ben", password: "secret" });
  await enablePush(getPush(client), {});
  offline = true;
  await assert.rejects(client.auth.signOut());
  await settle();
  assert.equal(subscription, null);
  offline = false;
});

test("where a browser cannot do it, the reason is clear", async () => {
  await client.auth.signIn({ email: "ada", password: "secret" });
  const why = async (options = {}) => {
    const result = await enablePush(getPush(client), options);
    assert.equal(result.code, "unsupported");
    return result.reason;
  };
  assert.match(await why({ worker: "/missing.js" }), /missing\.js is missing.*public folder/);
  define("isSecureContext", false);
  assert.match(await why(), /https/);
  define("isSecureContext", true);
  delete globalThis.PushManager;
  assert.match(await why(), /no push notifications/);
  navigator.userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari";
  assert.match(await why(), /Home Screen/);
  define("PushManager", class {});
  Notification.permission = "denied";
  const denied = await enablePush(getPush(client), {});
  assert.deepEqual([denied.code, denied.canAskAgain], ["denied", false]);
});
