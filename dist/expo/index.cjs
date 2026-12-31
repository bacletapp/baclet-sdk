"use strict";
const GRADLE_PLUGIN = "com.google.gms.google-services";
const GRADLE_CLASSPATH = "com.google.gms:google-services";
const GRADLE_VERSION = "4.4.4";
const stop = (message) => {
    throw new Error(`@baclet/sdk/expo: ${message}`);
};
/** Expo's own plugin tools, from the app's Expo and not from another copy. */
function configPlugins() {
    try {
        return require(require.resolve("expo/config-plugins", { paths: [process.cwd()] }));
    }
    catch {
        try {
            return require("expo/config-plugins");
        }
        catch {
            return stop("expo was not found. Install it in this app first.");
        }
    }
}
async function setupFile(pkg, options) {
    const address = options.apiUrl || process.env.EXPO_PUBLIC_BACLET_API_URL;
    const key = options.publishableKey || process.env.EXPO_PUBLIC_BACLET_PUBLISHABLE_KEY;
    if (!address || !key) {
        stop("set EXPO_PUBLIC_BACLET_API_URL and EXPO_PUBLIC_BACLET_PUBLISHABLE_KEY in .env, or pass apiUrl and publishableKey to the plugin. On EAS, add them to the build's environment.");
    }
    const project = /^pb_([0-9a-fA-F-]{36})_/.exec(key);
    if (!project)
        stop("the publishable key is not right. Copy it from API Keys in the Baclet dashboard. It starts with pb_.");
    const base = (/^https?:\/\//.test(address) ? address : `https://${address}`).replace(/\/+$/, "").replace(/\/v1$/, "");
    let response;
    try {
        response = await fetch(`${base}/v1/projects/${project[1]}/push/setup?package=${encodeURIComponent(pkg)}`, {
            headers: { Accept: "application/json", "X-Baclet-Publishable-Key": key },
            signal: AbortSignal.timeout(60_000),
        });
    }
    catch (error) {
        return stop(`could not reach ${base}. ${error instanceof Error ? error.message : ""}`.trim());
    }
    const text = await response.text();
    if (response.status === 404)
        stop(`${pkg} is not registered for push notifications. Add it in the Baclet dashboard, under Push, and build again. If only your iPhone app gets notifications, set push to "ios" in this plugin.`);
    let body;
    try {
        body = JSON.parse(text);
    }
    catch {
        stop(`${base} answered ${response.status} and no setup file.`);
    }
    if (!response.ok)
        stop(body?.detail || `${base} answered ${response.status}.`);
    if (!body?.client?.some((app) => app?.client_info?.android_client_info?.package_name === pkg))
        stop(`the setup file from ${base} is not for ${pkg}.`);
    return `${JSON.stringify(body, null, 2)}\n`;
}
function addClasspath(gradle) {
    if (gradle.includes(GRADLE_CLASSPATH) || gradle.includes(GRADLE_PLUGIN))
        return gradle;
    const changed = gradle.replace(/dependencies\s*\{/, (found) => `${found}\n        classpath '${GRADLE_CLASSPATH}:${GRADLE_VERSION}'`);
    return changed === gradle ? stop("android/build.gradle has no dependencies to add Google's plugin to.") : changed;
}
function applyPlugin(gradle) {
    return gradle.includes(GRADLE_PLUGIN) ? gradle : `${gradle.trimEnd()}\n\napply plugin: '${GRADLE_PLUGIN}'\n`;
}
function refuseOwnFirebase(config) {
    if (config.android?.googleServicesFile) {
        stop("this app sets android.googleServicesFile, so it has a Firebase project of its own. Remove that line to use Baclet's push notifications, or set \"push\" to \"ios\" in this plugin if only your iPhone app gets them.");
    }
}
/** Prepares an Expo app for Baclet's push notifications while `expo prebuild` or EAS Build runs. */
function withBaclet(config, options) {
    if (!options?.push)
        return config;
    // Checked here as well, because Expo copies that file before this plugin's own step runs.
    if (options.push !== "ios")
        refuseOwnFirebase(config);
    let changed = config;
    if (options.push !== "android")
        changed = withIPhone(changed);
    if (options.push !== "ios")
        changed = withAndroid(changed, options);
    return changed;
}
/** An iPhone app needs no file from Baclet, and expo-notifications adds the entitlement itself. */
function withIPhone(config) {
    return configPlugins().withEntitlementsPlist(config, (mod) => {
        if (!mod.ios?.bundleIdentifier)
            stop("set ios.bundleIdentifier in app.json, for example \"com.mycompany.shop\".");
        return mod;
    });
}
function withAndroid(config, options) {
    const { withAppBuildGradle, withDangerousMod, withProjectBuildGradle } = configPlugins();
    const groovy = (edit) => (mod) => {
        if (mod.modResults.language !== "groovy")
            stop("it can only change build.gradle files, not build.gradle.kts.");
        mod.modResults.contents = edit(mod.modResults.contents);
        return mod;
    };
    let changed = withDangerousMod(config, ["android", async (mod) => {
            refuseOwnFirebase(mod);
            const pkg = mod.android?.package;
            if (!pkg)
                stop("set android.package in app.json, for example \"com.mycompany.shop\".");
            const file = require("path").join(mod.modRequest.platformProjectRoot, "app", "google-services.json");
            await require("fs").promises.writeFile(file, await setupFile(pkg, options));
            return mod;
        }]);
    changed = withProjectBuildGradle(changed, groovy(addClasspath));
    return withAppBuildGradle(changed, groovy(applyPlugin));
}
module.exports = withBaclet;
