import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

// Leave only what an Expo app has, before the SDK loads.
const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
define("window", globalThis);
define("navigator", { product: "ReactNative" });
const modules = { ExpoApplication: { applicationId: "com.shop.app" }, ExponentConstants: { deviceName: "Pixel 9" } };
define("expo", { modules });

const { initializeBaclet } = await import("../dist/react-native/index.js");
const { BacletClient } = await import("../dist/index.js");
const { enablePush, getPush, sendPush } = await import("../dist/push/index.js");

const project = "11111111-1111-1111-1111-111111111111";
const publishableKey = `pb_${project}_abcdef1234567890`;
const person = (id) => ({ user: { id, display_name: id, status: "active", created_at: "", updated_at: "" }, tokens: { access_token: `a-${id}`, refresh_token: `r-${id}`, expires_in: 3600, token_type: "Bearer" } });
const json = (body, status = 200) => ({ ok: status < 300, status, text: async () => JSON.stringify(body), json: async () => body });
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const crypto = { getRandomValues: (array) => array.fill(7) };
const warnings = [];
console.warn = (...text) => warnings.push(text.join(" "));

const saved = () => {
  const values = new Map();
  return { values, getItem: async (key) => values.get(key) ?? null, setItem: async (key, value) => { values.set(key, value); }, removeItem: async (key) => { values.delete(key); } };
};

/** What expo-notifications does on a phone. */
function fakeNotifications({ granted = false, answer = true, token = "token-1", type = "android", last = null } = {}) {
  const phone = { calls: [], taps: [], tokens: [], handler: null, last };
  const on = (list) => (listener) => { list.push(listener); return { remove() {} }; };
  return {
    phone,
    getPermissionsAsync: async () => ({ granted, canAskAgain: true }),
    requestPermissionsAsync: async () => { phone.calls.push("ask"); granted = answer; return { granted }; },
    setNotificationChannelAsync: async (id, channel) => { phone.calls.push(`channel ${id} ${channel.importance}`); },
    getDevicePushTokenAsync: async () => { phone.calls.push("token"); if (token instanceof Error) throw token; return { type, data: token }; },
    unregisterForNotificationsAsync: async () => { phone.calls.push("unregister"); },
    addPushTokenListener: on(phone.tokens),
    addNotificationResponseReceivedListener: on(phone.taps),
    getLastNotificationResponse: () => phone.last,
    clearLastNotificationResponse: () => { phone.last = null; },
    setNotificationHandler: (handler) => { phone.handler = handler; },
  };
}
const tap = (identifier, data = { url: "/orders/1", id: 7 }) => ({ actionIdentifier: "expo.modules.notifications.actions.DEFAULT", notification: { request: { identifier, content: { title: "Hello", body: "Text", data } } } });

let app = 0;
async function start({ storage = saved(), id = "ada", answer = () => undefined } = {}) {
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname.replace(`/${project}`, "");
    const request = { path, method: init.method, body: init.body && JSON.parse(init.body), as: init.headers.Authorization };
    requests.push(request);
    const special = await answer(request);
    if (special) return special;
    if (path.endsWith("/login")) return json(person(request.body.email));
    if (path.endsWith("/me")) return json({ user: person(init.headers.Authorization.slice(9)).user });
    return json({ message: "ok" });
  };
  const client = initializeBaclet({ apiUrl: "api.baclet.app", publishableKey, storage, crypto }, `push-${app += 1}`);
  globalThis.fetch = originalFetch;
  if (id) await client.auth.signIn({ email: id, password: "secret" });
  requests.length = 0;
  return { client, requests, storage, devices: () => requests.filter((r) => r.path.endsWith("/push/devices")) };
}

test("enablePush asks, makes the channel, and registers the phone once", async () => {
  const { client, devices } = await start();
  const notifications = fakeNotifications();
  assert.deepEqual(await enablePush(getPush(client), { notifications }), { enabled: true });
  assert.deepEqual(notifications.phone.calls, ["channel default 6", "token", "ask"]);
  assert.deepEqual(devices(), [{ path: "/v1/projects/push/devices", method: "POST", as: "Bearer a-ada", body: { token: "token-1", package: "com.shop.app", platform: "android", name: "Pixel 9" } }]);
  await enablePush(getPush(client), { notifications });
  assert.equal(devices().length, 1);
  assert.equal(notifications.phone.taps.length, 1);
  assert.equal(notifications.phone.tokens.length, 1);

  // Google changed the token while the app was open.
  notifications.phone.tokens[0]({ type: "android", data: "token-2" });
  await settle();
  assert.equal(devices().at(-1).body.token, "token-2");
});

test("a person who says no is not registered", async () => {
  const { client, devices } = await start();
  const result = await enablePush(getPush(client), { notifications: fakeNotifications({ answer: false }) });
  assert.deepEqual([result.code, result.canAskAgain], ["denied", true]);
  assert.equal(devices().length, 0);
});

test("sign-out removes the phone while the session still works", async () => {
  const { client, requests, devices } = await start();
  const notifications = fakeNotifications({ granted: true });
  await enablePush(getPush(client), { notifications });
  await settle();
  requests.length = 0;
  await client.auth.signOut();
  assert.deepEqual(requests.map((r) => `${r.method} ${r.path} ${r.as}`), ["DELETE /v1/projects/push/devices Bearer a-ada", "POST /v1/auth/logout Bearer a-ada"]);
  assert.deepEqual(requests[0].body, { token: "token-1" });
  await settle();
  assert.ok(!notifications.phone.calls.includes("unregister"));
  // The next person on the same phone
  await client.auth.signIn({ email: "ben", password: "secret" });
  await enablePush(getPush(client), { notifications });
  assert.equal(devices().at(-1).as, "Bearer a-ben");
});

test("sign-out after a restart removes the phone too, before enablePush ran", async () => {
  const storage = saved();
  const first = await start({ storage });
  await enablePush(getPush(first.client), { notifications: fakeNotifications({ granted: true }) });
  await settle();
  const second = await start({ storage, id: null });
  await second.client.auth.signOut();
  assert.deepEqual(second.devices().map((r) => [r.method, r.body.token]), [["DELETE", "token-1"]]);
});

test("sign-out without a connection still signs out, and the token stops working", async () => {
  let offline = false;
  const { client } = await start({ answer: () => { if (offline) throw new TypeError("Network request failed"); } });
  const notifications = fakeNotifications({ granted: true });
  await enablePush(getPush(client), { notifications });
  await settle();
  offline = true;
  await assert.rejects(client.auth.signOut(), /Network/);
  assert.equal(await client.auth.getSession(), null);
  await settle();
  assert.ok(notifications.phone.calls.includes("unregister"));
});

test("being offline does not turn a signed-in person's notifications off", async () => {
  let offline = false;
  const { client } = await start({ answer: () => { if (offline) throw new TypeError("Network request failed"); } });
  const notifications = fakeNotifications({ granted: true });
  offline = true;
  await assert.rejects(enablePush(getPush(client), { notifications }), /Network/);
  await settle();
  assert.ok(!notifications.phone.calls.includes("unregister"));
  offline = false;
  assert.deepEqual(await enablePush(getPush(client), { notifications }), { enabled: true });
});

const onIPhone = () => { modules.ExponentConstants = { deviceName: "iPhone", platform: { ios: {} } }; };
const onAndroid = () => { modules.ExponentConstants = { deviceName: "Pixel 9", platform: { android: {} } }; };

test("an iPhone asks first, needs no channel, and works like Android after that", async () => {
  onIPhone();
  try {
    const { client, requests, devices } = await start();
    const opened = [];
    const notifications = fakeNotifications({ type: "ios", token: "ab".repeat(32), last: tap("i1") });
    assert.deepEqual(await enablePush(getPush(client), { notifications, onOpen: (n) => opened.push(n.url) }), { enabled: true });
    assert.deepEqual(notifications.phone.calls, ["ask", "token"]);
    assert.deepEqual(devices()[0].body, { token: "ab".repeat(32), package: "com.shop.app", platform: "ios", name: "iPhone" });
    notifications.phone.taps[0](tap("i1"));
    assert.deepEqual(opened, ["/orders/1"]);
    notifications.phone.tokens[0]({ type: "ios", data: "cd".repeat(32) });
    await settle();
    assert.equal(devices().at(-1).body.token, "cd".repeat(32));
    requests.length = 0;
    await client.auth.signOut();
    assert.deepEqual(requests.map((r) => r.method + r.path), ["DELETE/v1/projects/push/devices", "POST/v1/auth/logout"]);

    const no = await start();
    const refused = fakeNotifications({ type: "ios", answer: false });
    const result = await enablePush(getPush(no.client), { notifications: refused });
    assert.deepEqual([result.code, result.canAskAgain], ["denied", false]);
    assert.ok(!refused.phone.calls.includes("token"));
    assert.equal(no.devices().length, 0);
    const failed = await enablePush(getPush(no.client), { notifications: fakeNotifications({ type: "ios", token: new Error("no valid aps-environment entitlement") }) });
    assert.match(failed.reason, /signed with your Apple Developer account.*aps-environment/);
  } finally {
    onAndroid();
  }
});

test("each tap opens once, also one that started the app", async () => {
  const opened = [];
  const onOpen = (n) => opened.push(n);
  const storage = saved();
  const { client } = await start({ storage });
  const notifications = fakeNotifications({ granted: true, last: tap("m1") });
  await enablePush(getPush(client), { notifications, onOpen });
  assert.deepEqual(opened, [{ title: "Hello", body: "Text", url: "/orders/1", data: { id: 7 } }]);
  const [listener] = notifications.phone.taps;
  listener(tap("m1")); // the event comes as well
  listener(tap("m2", null));
  listener(tap("m2", null));
  await enablePush(getPush(client), { notifications, onOpen });
  assert.deepEqual(opened.map((n) => n.url), ["/orders/1", "/"]);
  await settle();
  // Android closed the app, and gives it the old tap again when it comes back.
  const again = await start({ storage, id: null });
  await enablePush(getPush(again.client), { notifications: fakeNotifications({ granted: true, last: tap("m2") }), onOpen });
  assert.equal(opened.length, 2);
});

test("the app decides what shows while it is open", async () => {
  const { client } = await start();
  const notifications = fakeNotifications({ granted: true });
  const shows = async (n) => (await notifications.phone.handler.handleNotification(n.notification)).shouldShowBanner;
  await enablePush(getPush(client), { notifications });
  assert.equal(await shows(tap("a")), true);
  await enablePush(getPush(client), { notifications, shouldShow: (n) => n.url !== "/chats/1" });
  assert.equal(await shows(tap("b", { url: "/chats/1" })), false);
  assert.equal(await shows(tap("c", { url: "/chats/2" })), true);
  const error = console.error;
  console.error = () => {};
  await enablePush(getPush(client), { notifications, shouldShow: () => { throw new Error("oops"); } });
  assert.equal(await shows(tap("d")), true);
  console.error = error;
});

test("where push cannot work, nothing happens and the reason is clear", async () => {
  const { client, requests } = await start();
  const never = new Proxy({}, { get: (_, name) => { throw new Error(`called ${String(name)}`); } });
  const why = async (...args) => {
    const notifications = args.length ? args[0] : never;
    warnings.length = 0;
    const result = await enablePush(getPush(client), { notifications });
    assert.equal(result.enabled, false);
    assert.equal(result.code, "unsupported");
    assert.match(warnings[0], /push notifications are off/);
    return result.reason;
  };
  modules.ExpoGo = {};
  assert.match(await why(), /Expo Go/);
  delete modules.ExpoGo;
  define("expo", undefined);
  assert.match(await why(), /Expo/);
  define("expo", { modules });
  assert.match(await why(fakeNotifications({ type: "tv" })), /Android phones, iPhones and browsers/);
  assert.match(await why(undefined), /expo-notifications/);
  assert.match(await why(fakeNotifications({ token: new Error("Default FirebaseApp is not initialized") })), /plugin and a new build.*FirebaseApp/);
  assert.equal(requests.length, 0);
  const out = await start({ id: null });
  assert.equal((await enablePush(getPush(out.client), { notifications: never })).code, "signed_out");
});

test("sendPush needs the secret key", async () => {
  const { client, requests } = await start();
  await assert.rejects(sendPush(getPush(client), { to: "u1", title: "x" }), /Only a server/);
  assert.equal(requests.length, 0);
  define("navigator", undefined);
  let sent;
  const secretKey = `sk_${"x".repeat(43)}`;
  const admin = new BacletClient({ apiUrl: "api.baclet.app", publishableKey, secretKey, fetch: async (url, init) => { sent = [url, init]; return json({ phones: 2 }); } });
  const message = { to: ["u1", "u2"], title: "Hi", body: "Text", url: "/x", data: { id: 1 } };
  assert.deepEqual(await sendPush(getPush(admin), message), { phones: 2 });
  assert.equal(sent[0], `https://api.baclet.app/v1/projects/${project}/push/send`);
  assert.equal(sent[1].headers.Authorization, `Bearer ${secretKey}`);
  assert.deepEqual(JSON.parse(sent[1].body), message);
  define("navigator", { product: "ReactNative" });
});

test("the build plugin loads with require() and does nothing until push is on", () => {
  const plugin = createRequire(import.meta.url)("@baclet/sdk/expo");
  const config = { name: "shop" };
  assert.equal(plugin(config), config);
  assert.equal(plugin(config, { push: false }), config);
  assert.throws(() => plugin({ android: { googleServicesFile: "./x.json" } }, { push: true }), /a Firebase project of its own/);
  assert.throws(() => plugin({ android: { googleServicesFile: "./x.json" } }, { push: "ios" }), /expo was not found/);
});
