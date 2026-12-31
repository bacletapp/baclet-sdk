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
        content: {
            title?: string | null;
            body?: string | null;
            data?: Record<string, unknown> | null;
        };
    };
}
interface ExpoResponse {
    notification: ExpoNotification;
}
/** The parts of `expo-notifications` that Baclet uses. Pass everything from it. */
export interface ExpoNotificationsLike {
    getPermissionsAsync(): Promise<{
        granted: boolean;
        canAskAgain?: boolean;
    }>;
    requestPermissionsAsync(): Promise<{
        granted: boolean;
        canAskAgain?: boolean;
    }>;
    setNotificationChannelAsync(id: string, channel: {
        name: string;
        importance: number;
    }): Promise<unknown>;
    getDevicePushTokenAsync(): Promise<{
        type: string;
        data: unknown;
    }>;
    unregisterForNotificationsAsync(): Promise<void>;
    addPushTokenListener(listener: (token: {
        type: string;
        data: unknown;
    }) => void): Subscription;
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
export type EnablePushResult = {
    enabled: true;
} | {
    enabled: false;
    /** The person said no. */
    code: "denied";
    /** False when the app cannot ask again. Then show a button that opens the settings, with `Linking.openSettings()`. */
    canAskAgain: boolean;
    reason: string;
} | {
    enabled: false;
    /**
     * `unsupported`: this app, phone or browser cannot get them. `needs_click`: a website may ask only
     * after a click, so call enablePush from a button.
     */
    code: "signed_out" | "unsupported" | "needs_click";
    /** Why, in words for a developer. */
    reason: string;
};
export declare function getPush(client?: BacletClient): Push;
/**
 * Sends a notification to every phone of these people. It needs the secret key, so it runs on your
 * server or in a function, never in an app. Returns how many phones get it.
 */
export declare function sendPush(push: Push, message: PushMessage): Promise<{
    phones: number;
}>;
/**
 * Turns on notifications for the person who is signed in on this phone or browser. Call it after sign-in
 * and each time the app starts. Calling it again is safe.
 */
export declare function enablePush(push: Push, options: EnablePushOptions): Promise<EnablePushResult>;
export {};
