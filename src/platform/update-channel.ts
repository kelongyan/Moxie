/** The channel an update check asks: "stable" reads the newest stable
 *  release, "beta" also gets release candidates. Checks always ask "stable"
 *  since Settings stopped offering the choice. */
export type UpdateChannel = "stable" | "beta";

/** Where release metadata and installers are read from. Gitee is the default;
 *  GitHub is both the mirror and the automatic fallback. */
export type UpdateSource = "gitee" | "github";
