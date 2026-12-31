import { BacletError, getBaclet } from "../index.js";
import type { BacletClient } from "../index.js";
import { enableWebPush } from "./web.js";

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
  requestPermissionsAsync(): Promise<{ granted: boolean; canAskAgain?: boolean }>;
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
  /**
   * For Android and iPhone: everything from `expo-notifications`, as in
   * `import * as Notifications from "expo-notifications"`. A website needs none.
   */
  notifications?: ExpoNotificationsLike;
  /** Runs once for each notification that the person taps, also when the tap started the app. */
  onOpen?: (notification: PushNotification) => void;
  /**
   * Whether to show a notification that arrives while the app is open. Without it, all are shown.
   * An open chat can return false for its own messages.
   */
  shouldShow?: (notification: PushNotification) => boolean | Promise<boolean>;
  /** The name of the notification channel in Android's settings. It is "Notifications" by default. */
  channelName?: string;
  /** For websites: where the service worker is. It is `/baclet-push.js` by default. */
  worker?: string;
  /** For websites: the picture in the notification, such as `/icon.png`. */
  icon?: string;
}

export type EnablePushResult =
  | { enabled: true }
  | {
      enabled: false;
      /** The person said no. */
      code: "denied";
      /** False when the app cannot ask again. Then show a button that opens the settings, with `Linking.openSettings()`. */
      canAskAgain: boolean;
      reason: string;
    }
  | {
      enabled: false;
      /**
       * `unsupported`: this app, phone or browser cannot get them. `needs_click`: a website may ask only
       * after a click, so call enablePush from a button.
       */
      code: "signed_out" | "unsupported" | "needs_click";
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
  options: NativeOptions;
  /** The person and the token that the server knows. */
  registered?: string;
  opened: Set<string>;
}

type NativeOptions = EnablePushOptions & { notifications: ExpoNotificationsLike };

const enabled = new WeakMap<BacletClient, Enabled>();

/**
 * Turns on notifications for the person who is signed in on this phone or browser. Call it after sign-in
 * and each time the app starts. Calling it again is safe.
 */
export async function enablePush(push: Push, options: EnablePushOptions): Promise<EnablePushResult> {
  const { client } = push;
  const { notifications } = options;
  const unsupported = (reason: string): EnablePushResult => {
    console.warn(`Baclet push notifications are off: ${reason}`);
    return { enabled: false, code: "unsupported", reason };
  };
  const signedOut: EnablePushResult = { enabled: false, code: "signed_out", reason: "Nobody is signed in. Call enablePush after sign-in." };
  if (client.secretKey) return unsupported("A server has no notifications to show. Use sendPush there.");
  // Nothing is awaited before the browser's question, which has to answer a click.
  if (typeof document !== "undefined") return isSignedIn(client) ? enableWebPush(client, options, unsupported) : signedOut;
  if (!nativeModules()) return unsupported("They work in apps built with Expo, and in browsers.");
  if (nativeModules()?.ExpoGo) {
    return unsupported("Expo Go cannot receive them. Make a development build with `npx expo run:android`, `npx expo run:ios` or EAS Build.");
  }
  if (!notifications) return unsupported("Pass everything from expo-notifications as `notifications`.");
  if (client.platform?.ready) await client.platform.ready;
  if (!isSignedIn(client)) return signedOut;

  const native: NativeOptions = { ...options, notifications };
  let state = enabled.get(client);
  if (state) state.options = native;
  else enabled.set(client, (state = { options: native, opened: new Set() }));

  const ios = isIPhone();
  const getToken = async (): Promise<{ type: string; data: unknown } | EnablePushResult> => {
    try {
      const token = await notifications.getDevicePushTokenAsync();
      if (token.type === (ios ? "ios" : "android")) return token;
      return unsupported("Baclet sends to Android phones, iPhones and browsers.");
    } catch (error) {
      const why = ios
        ? "This iPhone gave no push token. The app needs the expo-notifications plugin and a new build that is signed with your Apple Developer account."
        : "This phone gave no push token. The app needs the @baclet/sdk/expo plugin and a new build, and the phone needs Google Play.";
      return unsupported(`${why} ${error instanceof Error ? error.message : ""}`.trim());
    }
  };
  let token: Awaited<ReturnType<typeof getToken>> | undefined;
  if (!ios) {
    // Android asks for permission only once there is a channel.
    await notifications.setNotificationChannelAsync(CHANNEL, { name: options.channelName ?? "Notifications", importance: HIGH_IMPORTANCE });
    token = await getToken();
    if ("enabled" in token) return token;
  }
  listen(client, state);
  let permission = await notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain !== false) permission = await notifications.requestPermissionsAsync();
  if (!permission.granted) {
    // An iPhone asks once in the app's life.
    return { enabled: false, code: "denied", canAskAgain: !ios && permission.canAskAgain !== false, reason: "The person does not allow notifications. They can turn them on in the phone's settings." };
  }
  token ??= await getToken();
  if ("enabled" in token) return token;
  await register(client, state, token.data);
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
  if (typeof pkg !== "string") throw new BacletError("Baclet could not read the app's package name or bundle ID. Use Expo SDK 53 or newer, with expo-notifications.", 500);
  const name = modules?.ExponentConstants?.deviceName;
  // Saved first, so that a sign-out in the meantime removes it too.
  client.save("push_token", token);
  await client.dataRequest(`/v1/projects/${client.projectID}/push/devices`, {
    method: "POST",
    body: { token, package: pkg, platform: isIPhone() ? "ios" : "android", name: typeof name === "string" ? name : undefined },
  });
  state.registered = key;
}

function read(notification: ExpoNotification): PushNotification {
  const { title, body, data } = notification.request.content;
  const { url, ...rest } = data ?? {};
  return { title: title ?? "", body: body ?? "", url: typeof url === "string" && url ? url : "/", data: rest };
}

function isIPhone(): boolean {
  const platform = nativeModules()?.ExponentConstants?.platform as { ios?: unknown } | undefined;
  return Boolean(platform?.ios);
}

function isSignedIn(client: BacletClient): boolean {
  return client.dataScope !== client.publishableKey;
}

/** Expo's native modules. There are none on a server. */
function nativeModules(): Record<string, Record<string, unknown> | undefined> | undefined {
  return (globalThis as { expo?: { modules?: Record<string, Record<string, unknown> | undefined> } }).expo?.modules;
}
