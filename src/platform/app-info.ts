import { getVersion } from "@tauri-apps/api/app";
import { inBrowser } from "./runtime";
import packageJson from "../../package.json";

/** The app's version; the package version is the browser preview fallback. */
export function appVersion(): Promise<string> {
  return inBrowser
    ? Promise.resolve(packageJson.version)
    : getVersion()
        .then((version) => version || packageJson.version)
        .catch(() => packageJson.version);
}
