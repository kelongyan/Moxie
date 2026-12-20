/** Settings' `updateChannel`: "stable" reads the newest stable release,
 *  "beta" also gets release candidates; Rust treats anything else as stable. */
export type UpdateChannel = "stable" | "beta";
export const UPDATE_CHANNELS: readonly UpdateChannel[] = ["stable", "beta"];

/** Where release metadata and installers are read from. Gitee is the default;
 *  GitHub is both the mirror and the automatic fallback. */
export type UpdateSource = "gitee" | "github";
export const UPDATE_SOURCES: readonly UpdateSource[] = ["gitee", "github"];
