import { BacletError, getBaclet } from "../index.js";
import { enableWebPush } from "./web.js";
/** Android's own name for "makes a sound and appears on the screen", in expo-notifications. */
const HIGH_IMPORTANCE = 6;
const CHANNEL = "default";
export function getPush(client = getBaclet()) {
    return { client };
}
/**
 * Sends a notification to every phone of these people. It needs the secret key, so it runs on your
 * server or in a function, never in an app. Returns how many phones get it.
 */
export async function sendPush(push, message) {
    if (!push.client.secretKey) {
        throw new BacletError("Only a server can send notifications. Call sendPush where the client has the secret key, or add a rule under Push in the dashboard.", 403);
    }
    return push.client.dataRequest(`/v1/projects/${push.client.projectID}/push/send`, { method: "POST", body: message });
}
const enabled = new WeakMap();
/**
 * Turns on notifications for the person who is signed in on this phone or browser. Call it after sign-in
 * and each time the app starts. Calling it again is safe.
 */
export async function enablePush(push, options) {
    const { client } = push;
    const { notifications } = options;
    const unsupported = (reason) => {
        console.warn(`Baclet push notifications are off: ${reason}`);
        return { enabled: false, code: "unsupported", reason };
    };
    const signedOut = { enabled: false, code: "signed_out", reason: "Nobody is signed in. Call enablePush after sign-in." };
    if (client.secretKey)
        return unsupported("A server has no notifications to show. Use sendPush there.");
    // Nothing is awaited before the browser's question, which has to answer a click.
    if (typeof document !== "undefined")
        return isSignedIn(client) ? enableWebPush(client, options, unsupported) : signedOut;
    if (!nativeModules())
        return unsupported("They work in apps built with Expo, and in browsers.");
    if (nativeModules()?.ExpoGo) {
        return unsupported("Expo Go cannot receive them. Make a development build with `npx expo run:android`, `npx expo run:ios` or EAS Build.");
    }
    if (!notifications)
        return unsupported("Pass everything from expo-notifications as `notifications`.");
    if (client.platform?.ready)
        await client.platform.ready;
    if (!isSignedIn(client))
        return signedOut;
    const native = { ...options, notifications };
    let state = enabled.get(client);
    if (state)
        state.options = native;
    else
        enabled.set(client, (state = { options: native, opened: new Set() }));
    const ios = isIPhone();
    const getToken = async () => {
        try {
            const token = await notifications.getDevicePushTokenAsync();
            if (token.type === (ios ? "ios" : "android"))
                return token;
            return unsupported("Baclet sends to Android phones, iPhones and browsers.");
        }
        catch (error) {
            const why = ios
                ? "This iPhone gave no push token. The app needs the expo-notifications plugin and a new build that is signed with your Apple Developer account."
                : "This phone gave no push token. The app needs the @baclet/sdk/expo plugin and a new build, and the phone needs Google Play.";
            return unsupported(`${why} ${error instanceof Error ? error.message : ""}`.trim());
        }
    };
    let token;
    if (!ios) {
        // Android asks for permission only once there is a channel.
        await notifications.setNotificationChannelAsync(CHANNEL, { name: options.channelName ?? "Notifications", importance: HIGH_IMPORTANCE });
        token = await getToken();
        if ("enabled" in token)
            return token;
    }
    listen(client, state);
    let permission = await notifications.getPermissionsAsync();
    if (!permission.granted && permission.canAskAgain !== false)
        permission = await notifications.requestPermissionsAsync();
    if (!permission.granted) {
        // An iPhone asks once in the app's life.
        return { enabled: false, code: "denied", canAskAgain: !ios && permission.canAskAgain !== false, reason: "The person does not allow notifications. They can turn them on in the phone's settings." };
    }
    token ??= await getToken();
    if ("enabled" in token)
        return token;
    await register(client, state, token.data);
    return { enabled: true };
}
const listening = new WeakSet();
function listen(client, state) {
    const { notifications } = state.options;
    notifications.setNotificationHandler({
        async handleNotification(notification) {
            let show = true;
            try {
                show = (await state.options.shouldShow?.(read(notification))) ?? true;
            }
            catch (error) {
                console.error("shouldShow failed, so the notification is shown.", error);
            }
            return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
        },
    });
    if (!listening.has(client)) {
        listening.add(client);
        notifications.addNotificationResponseReceivedListener((response) => open(client, state, response));
        notifications.addPushTokenListener((token) => {
            if (isSignedIn(client))
                void register(client, state, token.data).catch((error) => console.warn("Baclet could not register the new push token.", error));
        });
        client.onAuthStateChanged(() => {
            if (isSignedIn(client))
                return;
            state.registered = undefined;
            // The session ended without a sign-out, or the sign-out had no connection. A token that
            // stops working is the only way left to keep one person's messages from the next.
            if (!client.saved("push_token"))
                return;
            client.save("push_token", null);
            void notifications.unregisterForNotificationsAsync().catch(() => { });
        });
    }
    // A tap that started the app came before anybody listened.
    const last = notifications.getLastNotificationResponse();
    if (last)
        open(client, state, last);
}
function open(client, state, response) {
    const { notifications, onOpen } = state.options;
    const id = response.notification.request.identifier;
    notifications.clearLastNotificationResponse();
    // Android gives the same tap again when it brings back an app that it had closed.
    if (id && (state.opened.has(id) || client.saved("push_opened") === id))
        return;
    if (id) {
        state.opened.add(id);
        client.save("push_opened", id);
    }
    onOpen?.(read(response.notification));
}
async function register(client, state, token) {
    if (typeof token !== "string" || !token)
        return;
    const key = `${client.dataScope} ${token}`;
    if (state.registered === key)
        return;
    const modules = nativeModules();
    const pkg = modules?.ExpoApplication?.applicationId;
    if (typeof pkg !== "string")
        throw new BacletError("Baclet could not read the app's package name or bundle ID. Use Expo SDK 53 or newer, with expo-notifications.", 500);
    const name = modules?.ExponentConstants?.deviceName;
    // Saved first, so that a sign-out in the meantime removes it too.
    client.save("push_token", token);
    await client.dataRequest(`/v1/projects/${client.projectID}/push/devices`, {
        method: "POST",
        body: { token, package: pkg, platform: isIPhone() ? "ios" : "android", name: typeof name === "string" ? name : undefined },
    });
    state.registered = key;
}
function read(notification) {
    const { title, body, data } = notification.request.content;
    const { url, ...rest } = data ?? {};
    return { title: title ?? "", body: body ?? "", url: typeof url === "string" && url ? url : "/", data: rest };
}
function isIPhone() {
    const platform = nativeModules()?.ExponentConstants?.platform;
    return Boolean(platform?.ios);
}
function isSignedIn(client) {
    return client.dataScope !== client.publishableKey;
}
/** Expo's native modules. There are none on a server. */
function nativeModules() {
    return globalThis.expo?.modules;
}
