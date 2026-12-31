import { BacletError } from "../index.js";
import type { BacletClient } from "../index.js";
import type { EnablePushOptions, EnablePushResult, PushNotification } from "./index.js";

interface Message {
  id?: string;
  title?: string;
  body?: string;
  data?: Record<string, unknown> | null;
}

interface Site {
  options: EnablePushOptions;
  registered?: string;
  opened: Set<string>;
}

const sites = new WeakMap<BacletClient, Site>();
const WORKER = "/baclet-push.js";
const TAP = "/baclet-push/tap";
/** A tap that nobody picked up is old news after this time. */
const TAP_MS = 5 * 60_000;

/** The same as on a phone, with the browser's own push service. */
export async function enableWebPush(client: BacletClient, options: EnablePushOptions, unsupported: (reason: string) => EnablePushResult): Promise<EnablePushResult> {
  if (!globalThis.isSecureContext) return unsupported("Browsers allow them only on https addresses, and on localhost.");
  if (!("serviceWorker" in navigator) || !("PushManager" in globalThis) || !("Notification" in globalThis)) {
    return unsupported(
      /iPhone|iPad/.test(navigator.userAgent)
        ? "On an iPhone they work only after the person adds the site to the Home Screen and opens it from there. It needs iOS 16.4 and a web app manifest."
        : "This browser has no push notifications.",
    );
  }
  if (Notification.permission === "default") {
    // Browsers ignore the question, or hide it, unless it answers a click.
    if (navigator.userActivation && !navigator.userActivation.isActive) {
      return { enabled: false, code: "needs_click", reason: "A browser asks only after a click. Show a button such as \"Turn on notifications\" and call enablePush from it." };
    }
    await Notification.requestPermission();
  }
  if (Notification.permission !== "granted") {
    return { enabled: false, code: "denied", canAskAgain: Notification.permission === "default", reason: "The person does not allow notifications. They can change it in the browser's settings for this site." };
  }

  let site = sites.get(client);
  if (site) site.options = options;
  else {
    sites.set(client, (site = { options, opened: new Set() }));
    listen(client, site);
  }
  await openWaiting(site);

  const { public_key: key } = await client.dataRequest<{ public_key: string }>(`/v1/projects/${client.projectID}/push/web`);
  const path = options.worker ?? WORKER;
  let registration: ServiceWorkerRegistration;
  try {
    // A scope of its own, so that it does not replace a service worker that the site already has.
    registration = await navigator.serviceWorker.register(options.icon ? `${path}?icon=${encodeURIComponent(options.icon)}` : path, { scope: path.replace(/[^/]*$/, "baclet-push/") });
  } catch {
    return unsupported(`The file ${path} is missing on this site. Copy it from node_modules/@baclet/sdk/worker/baclet-push.js to your public folder.`);
  }
  await active(registration);
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && toBase64(subscription.options.applicationServerKey) !== key) {
    await subscription.unsubscribe();
    subscription = null;
  }
  try {
    subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64(key) });
  } catch (error) {
    return unsupported(`The browser's push service did not answer. Brave and some company networks turn it off. ${error instanceof Error ? error.message : ""}`.trim());
  }
  const id = `${client.dataScope} ${subscription.endpoint}`;
  if (site.registered === id) return { enabled: true };
  client.save("push_token", subscription.endpoint);
  const { keys } = subscription.toJSON();
  if (!keys?.p256dh || !keys.auth) throw new BacletError("The browser gave no keys for its push subscription.", 500);
  await client.dataRequest(`/v1/projects/${client.projectID}/push/devices`, {
    method: "POST",
    body: { platform: "web", token: subscription.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth }, name: browserName() },
  });
  site.registered = id;
  return { enabled: true };
}

function listen(client: BacletClient, site: Site): void {
  navigator.serviceWorker.addEventListener("message", (event: MessageEvent<{ baclet?: string; message?: Message } | null>) => {
    const { baclet, message } = event.data ?? {};
    const [port] = event.ports;
    if (!message || !port) return;
    if (baclet === "open") {
      port.postMessage(true);
      open(site, message);
    } else if (baclet === "show") {
      void shouldShow(site, message).then((show) => port.postMessage(show));
    }
  });
  navigator.serviceWorker.startMessages?.();
  client.onAuthStateChanged(() => {
    if (client.dataScope !== client.publishableKey) return;
    site.registered = undefined;
    // The sign-out could not reach Baclet, so the browser ends the subscription itself.
    if (!client.saved("push_token")) return;
    client.save("push_token", null);
    void (async () => {
      const path = site.options.worker ?? WORKER;
      const registration = await navigator.serviceWorker.getRegistration(path.replace(/[^/]*$/, "baclet-push/"));
      await (await registration?.pushManager.getSubscription())?.unsubscribe();
    })().catch(() => {});
  });
}

async function shouldShow(site: Site, message: Message): Promise<boolean> {
  try {
    return (await site.options.shouldShow?.(read(message))) ?? true;
  } catch (error) {
    console.error("shouldShow failed, so the notification is shown.", error);
    return true;
  }
}

function open(site: Site, message: Message): void {
  if (message.id) {
    if (site.opened.has(message.id)) return;
    site.opened.add(message.id);
  }
  site.options.onOpen?.(read(message));
}

/** A tap that opened the site came before any page listened. */
async function openWaiting(site: Site): Promise<void> {
  try {
    const cache = await caches.open("baclet-push");
    const kept = await cache.match(TAP);
    // Only one of several tabs gets to delete it.
    if (!kept || !(await cache.delete(TAP))) return;
    const { at, message } = (await kept.json()) as { at: number; message: Message };
    if (Date.now() - at < TAP_MS) open(site, message);
  } catch {
    // Private windows can have no cache. The page is open at the right address anyway.
  }
}

function read(message: Message): PushNotification {
  const { url, ...data } = message.data ?? {};
  return { title: message.title ?? "", body: message.body ?? "", url: typeof url === "string" && url ? url : "/", data };
}

function active(registration: ServiceWorkerRegistration): Promise<void> {
  const worker = registration.installing ?? registration.waiting;
  if (registration.active || !worker) return Promise.resolve();
  return new Promise((resolve) => {
    worker.addEventListener("statechange", () => {
      if (worker.state === "activated" || worker.state === "redundant") resolve();
    });
  });
}

function toBase64(buffer: ArrayBuffer | null): string {
  return btoa(String.fromCharCode(...new Uint8Array(buffer ?? new ArrayBuffer(0)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
}

/** Enough for the owner to tell browsers apart in the dashboard. */
function browserName(): string {
  const agent = navigator.userAgent;
  const browser = /Edg/.test(agent) ? "Edge" : /OPR/.test(agent) ? "Opera" : /SamsungBrowser/.test(agent) ? "Samsung Internet" : /Firefox|FxiOS/.test(agent) ? "Firefox" : /Chrome|CriOS/.test(agent) ? "Chrome" : /Safari/.test(agent) ? "Safari" : "Browser";
  const system = /iPhone|iPad/.test(agent) ? "iPhone" : /Android/.test(agent) ? "Android" : /Windows/.test(agent) ? "Windows" : /Mac OS/.test(agent) ? "Mac" : /Linux/.test(agent) ? "Linux" : "";
  return system ? `${browser} on ${system}` : browser;
}
