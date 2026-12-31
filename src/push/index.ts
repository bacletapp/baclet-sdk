import { BacletError, getBaclet } from "../index.js";
import type { BacletClient } from "../index.js";

export interface Push {
  readonly client: BacletClient;
}

export interface PushMessage {
  /** A user's ID, or a list of up to 1,000. */
  to: string | string[];
  title: string;
  body?: string;
  /** Where a tap leads in the app, such as `/orders/42`. */
  url?: string;
  /** What your app reads from the notification. */
  data?: Record<string, unknown>;
}

export interface PushNotification {
  title: string;
  body: string;
  /** Where the tap leads. It is `/` when the message has no url. */
  url: string;
  data: Record<string, unknown>;
}

interface Subscription {
  remove(): void;
}

interface ExpoNotification {
  request: {
    identifier: string;
    content: { title?: string | null; body?: string | null; data?: Record<string, unknown> | null };
  };
}

interface ExpoResponse {
  notification: ExpoNotification;
}

/** The parts of `expo-notifications` that Baclet uses. Pass everything from it. */
export interface ExpoNotificationsLike {
  getPermissionsAsync(): Promise<{ granted: boolean; canAskAgain?: boolean }>;
  requestPermissionsAsync(): Promise<{ granted: boolean }>;
  setNotificationChannelAsync(id: string, channel: { name: string; importance: number }): Promise<unknown>;
  getDevicePushTokenAsync(): Promise<{ type: string; data: unknown }>;
  unregisterForNotificationsAsync(): Promise<void>;
  addPushTokenListener(listener: (token: { type: string; data: unknown }) => void): Subscription;
  addNotificationResponseReceivedListener(listener: (response: ExpoResponse) => void): Subscription;
  getLastNotificationResponse(): ExpoResponse | null;
  clearLastNotificationResponse(): void;
  setNotificationHandler(handler: {
    handleNotification(notification: ExpoNotification): Promise<{
      shouldShowBanner: boolean;
      shouldShowList: boolean;
      shouldPlaySound: boolean;
      shouldSetBadge: boolean;
    }>;
  } | null): void;
}

export interface EnablePushOptions {
  /** Everything from `expo-notifications`: `import * as Notifications from "expo-notifications"`. */
  notifications: ExpoNotificationsLike;
  /** Runs once for each notification that the person taps, also when the tap started the app. */
  onOpen?: (notification: PushNotification) => void;
  /**
   * Whether to show a notification that arrives while the app is open. Without it, all are shown.
   * An open chat can return false for its own messages.
   */
  shouldShow?: (notification: PushNotification) => boolean | Promise<boolean>;
  /** The name of the notification channel in Android's settings. It is "Notifications" by default. */
  channelName?: string;
}

export type EnablePushResult =
  | { enabled: true }
  | {
      enabled: false;
      /** `denied`: the person said no. `unsupported`: this is not an Android app that can get them. */
      code: "denied" | "signed_out" | "unsupported";
      /** Why, in words for a developer. */
      reason: string;
    };

/** Android's own name for "makes a sound and appears on the screen", in expo-notifications. */
const HIGH_IMPORTANCE = 6;
const CHANNEL = "default";

export function getPush(client: BacletClient = getBaclet()): Push {
  return { client };
}

/**
 * Sends a notification to every phone of these people. It needs the secret key, so it runs on your
 * server or in a function, never in an app. Returns how many phones get it.
 */
export async function sendPush(push: Push, message: PushMessage): Promise<{ phones: number }> {
  if (!push.client.secretKey) {
    throw new BacletError("Only a server can send notifications. Call sendPush where the client has the secret key, or add a rule under Push in the dashboard.", 403);
  }
  return push.client.dataRequest<{ phones: number }>(`/v1/projects/${push.client.projectID}/push/send`, { method: "POST", body: message });
}

interface Enabled {
  options: EnablePushOptions;
  /** The person and the token that the server knows. */
  registered?: string;
  opened: Set<string>;
}

const enabled = new WeakMap<BacletClient, Enabled>();

/**
 * Turns on notifications for the person who is signed in on this phone. Call it after sign-in and
 * each time the app starts. Calling it again is safe.
 */
export async function enablePush(push: Push, options: EnablePushOptions): Promise<EnablePushResult> {
  const { client } = push;
  const { notifications } = options;
  const unsupported = (reason: string): EnablePushResult => {
    console.warn(`Baclet push notifications are off: ${reason}`);
    return { enabled: false, code: "unsupported", reason };
  };
  if (client.secretKey) return unsupported("A server has no notifications to show. Use sendPush there.");
  if (typeof document !== "undefined" || !nativeModules()) return unsupported("They work in Android apps built with Expo, not on the web.");
  if (nativeModules()?.ExpoGo) {
    return unsupported("Expo Go cannot receive them. Make a development build with `npx expo run:android` or EAS Build.");
  }
  if (client.platform?.ready) await client.platform.ready;
  if (!isSignedIn(client)) return { enabled: false, code: "signed_out", reason: "Nobody is signed in. Call enablePush after sign-in." };

  let state = enabled.get(client);
  if (state) state.options = options;
  else enabled.set(client, (state = { options, opened: new Set() }));
  const current = state;

  // Android asks for permission only once there is a channel.
  await notifications.setNotificationChannelAsync(CHANNEL, { name: options.channelName ?? "Notifications", importance: HIGH_IMPORTANCE });
  let token: { type: string; data: unknown };
  try {
    token = await notifications.getDevicePushTokenAsync();
  } catch (error) {
    return unsupported(`This phone gave no push token. The app needs the @baclet/sdk/expo plugin and a new build, and the phone needs Google Play. ${error instanceof Error ? error.message : ""}`.trim());
  }
  if (token.type !== "android") return unsupported("Baclet sends to Android for now. iPhone comes later.");

  listen(client, current);
  let permission = await notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain !== false) permission = await notifications.requestPermissionsAsync();
  if (!permission.granted) {
    return { enabled: false, code: "denied", reason: "The person does not allow notifications. They can turn them on in the phone's settings." };
  }
  await register(client, current, token.data);
  return { enabled: true };
}

const listening = new WeakSet<BacletClient>();

function listen(client: BacletClient, state: Enabled): void {
  const { notifications } = state.options;
  notifications.setNotificationHandler({
    async handleNotification(notification) {
      let show = true;
      try {
        show = (await state.options.shouldShow?.(read(notification))) ?? true;
      } catch (error) {
        console.error("shouldShow failed, so the notification is shown.", error);
      }
      return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
    },
  });
  if (!listening.has(client)) {
    listening.add(client);
    notifications.addNotificationResponseReceivedListener((response) => open(client, state, response));
    notifications.addPushTokenListener((token) => {
      if (isSignedIn(client)) void register(client, state, token.data).catch((error) => console.warn("Baclet could not register the new push token.", error));
    });
    client.onAuthStateChanged(() => {
      if (isSignedIn(client)) return;
      state.registered = undefined;
      // The session ended without a sign-out, or the sign-out had no connection. A token that
      // stops working is the only way left to keep one person's messages from the next.
      if (!client.saved("push_token")) return;
      client.save("push_token", null);
      void notifications.unregisterForNotificationsAsync().catch(() => {});
    });
  }
  // A tap that started the app came before anybody listened.
  const last = notifications.getLastNotificationResponse();
  if (last) open(client, state, last);
}

function open(client: BacletClient, state: Enabled, response: ExpoResponse): void {
  const { notifications, onOpen } = state.options;
  const id = response.notification.request.identifier;
  notifications.clearLastNotificationResponse();
  // Android gives the same tap again when it brings back an app that it had closed.
  if (id && (state.opened.has(id) || client.saved("push_opened") === id)) return;
  if (id) {
    state.opened.add(id);
    client.save("push_opened", id);
  }
  onOpen?.(read(response.notification));
}

async function register(client: BacletClient, state: Enabled, token: unknown): Promise<void> {
  if (typeof token !== "string" || !token) return;
  const key = `${client.dataScope} ${token}`;
  if (state.registered === key) return;
  const modules = nativeModules();
  const pkg = modules?.ExpoApplication?.applicationId;
  if (typeof pkg !== "string") throw new BacletError("Baclet could not read the app's package name. Use Expo SDK 53 or newer, with expo-notifications.", 500);
  const name = modules?.ExponentConstants?.deviceName;
  // Saved first, so that a sign-out in the meantime removes it too.
  client.save("push_token", token);
  await client.dataRequest(`/v1/projects/${client.projectID}/push/devices`, {
    method: "POST",
    body: { token, package: pkg, platform: "android", name: typeof name === "string" ? name : undefined },
  });
  state.registered = key;
}

function read(notification: ExpoNotification): PushNotification {
  const { title, body, data } = notification.request.content;
  const { url, ...rest } = data ?? {};
  return { title: title ?? "", body: body ?? "", url: typeof url === "string" && url ? url : "/", data: rest };
}

function isSignedIn(client: BacletClient): boolean {
  return client.dataScope !== client.publishableKey;
}

/** Expo's native modules. There are none on the web or on a server. */
function nativeModules(): Record<string, Record<string, unknown> | undefined> | undefined {
  return (globalThis as { expo?: { modules?: Record<string, Record<string, unknown> | undefined> } }).expo?.modules;
}
