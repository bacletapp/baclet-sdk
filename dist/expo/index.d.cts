declare namespace withBaclet {
    interface Options {
        /** Set to true to receive push notifications, or name the one platform that receives them. */
        push?: boolean | "android" | "ios";
        /** Your API URL. By default it comes from EXPO_PUBLIC_BACLET_API_URL. */
        apiUrl?: string;
        /** Your publishable key. By default it comes from EXPO_PUBLIC_BACLET_PUBLISHABLE_KEY. */
        publishableKey?: string;
    }
}
/** Prepares an Expo app for Baclet's push notifications while `expo prebuild` or EAS Build runs. */
declare function withBaclet<Config>(config: Config, options?: withBaclet.Options | void): Config;
export = withBaclet;
