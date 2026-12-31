// Shows Baclet's push notifications while your site is closed. Copy this file to your site's public folder.
const TAP = "/baclet-push/tap";
const icon = new URL(self.location.href).searchParams.get("icon") || undefined;
// Safari takes the permission away from a site that gets a message and shows nothing.
const mustShow = /^((?!chrome|chromium|crios|android).)*safari/i.test(self.navigator.userAgent);

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("push", (event) => event.waitUntil(show(event.data)));
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification.data));
});

const pages = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });

/** Asks a page, and gives up after a second. */
const ask = (page, question) =>
  new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (event) => resolve(event.data);
    setTimeout(resolve, 1000);
    page.postMessage(question, [channel.port2]);
  });

async function show(data) {
  let message;
  try {
    message = data.json();
  } catch {
    message = { title: "New notification", body: "", data: {} };
  }
  if (!mustShow) {
    const visible = (await pages()).filter((page) => page.visibilityState === "visible");
    const answers = await Promise.all(visible.map((page) => ask(page, { baclet: "show", message })));
    if (answers.includes(false)) return;
  }
  await self.registration.showNotification(message.title, { body: message.body, icon, tag: message.id, data: message });
}

async function open(message) {
  const url = message?.data?.url;
  let target;
  try {
    target = new URL(typeof url === "string" && url ? url : "/", self.location.origin);
  } catch {
    target = new URL("/", self.location.origin);
  }
  if (target.protocol !== "https:" && target.origin !== self.location.origin) target = new URL("/", self.location.origin); // such as myshop://
  if (target.origin === self.location.origin) {
    const all = await pages();
    const page = all.find((p) => p.focused) || all.find((p) => p.visibilityState === "visible") || all[0];
    if (page) {
      await page.focus().catch(() => {});
      if (await ask(page, { baclet: "open", message })) return;
    }
    // No page listens yet. The next one that calls enablePush() finds the tap here.
    const cache = await self.caches.open("baclet-push");
    await cache.put(TAP, new Response(JSON.stringify({ at: Date.now(), message })));
  }
  await self.clients.openWindow(target.href);
}
