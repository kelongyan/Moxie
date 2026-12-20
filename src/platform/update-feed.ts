import type { UpdateChannel, UpdateSource } from "./update-channel";

export type { UpdateSource } from "./update-channel";

export interface ReleaseAsset {
  name?: unknown;
  browser_download_url?: unknown;
  digest?: unknown;
  sha256?: unknown;
  size?: unknown;
}

export interface UpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  notes: string | null;
  downloadUrl: string;
  sha256: string | null;
  /** Sidecar URL when the release host has no digest field. */
  sha256Url: string | null;
  source: UpdateSource;
}

export interface ReleaseRecord {
  tag_name: string;
  body?: string | null;
  prerelease?: boolean;
  draft?: boolean;
  assets?: ReleaseAsset[];
  html_url?: string | null;
  [key: string]: unknown;
}

export interface ParsedRelease {
  version: string;
  notes: string | null;
  downloadUrl: string;
  sha256: string | null;
  sha256Url: string | null;
}

const SEMVER =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/i;
const SHA256 = /^[0-9a-f]{64}$/i;
const SAFE_RELEASE_HOSTS = new Set([
  "gitee.com",
  "foruda.gitee.com",
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

interface VersionParts {
  core: [number, number, number];
  pre: string[];
}

function versionParts(value: string): VersionParts {
  const match = SEMVER.exec(String(value).trim());
  if (!match) throw new Error(`not a version: ${value}`);
  const core = [match[1], match[2], match[3]].map(Number) as [
    number,
    number,
    number,
  ];
  return { core, pre: match[4]?.split(".") ?? [] };
}

/** Semver precedence: build metadata is ignored, prereleases sort below the
 *  release they precede, and numeric prerelease identifiers compare numerically. */
export function compareVersions(left: string, right: string): number {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let index = 0; index < 3; index++) {
    if (a.core[index] !== b.core[index]) return a.core[index] - b.core[index];
  }
  if (a.pre.length === 0 || b.pre.length === 0)
    return b.pre.length - a.pre.length;
  for (let index = 0; index < Math.max(a.pre.length, b.pre.length); index++) {
    const leftPart = a.pre[index];
    const rightPart = b.pre[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    if (leftPart === rightPart) continue;
    const leftNumeric = /^\d+$/.test(leftPart);
    const rightNumeric = /^\d+$/.test(rightPart);
    if (leftNumeric && rightNumeric)
      return Number(leftPart) - Number(rightPart);
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
    return leftPart < rightPart ? -1 : 1;
  }
  return 0;
}

/** Only HTTPS URLs on the two release hosts (and their asset redirects) are
 *  handed to the updater or the OS browser. */
export function isSafeReleaseUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== "443") return false;
  return SAFE_RELEASE_HOSTS.has(url.hostname.toLowerCase());
}

function safeForSource(value: unknown, source?: UpdateSource): value is string {
  if (!isSafeReleaseUrl(value)) return false;
  if (!source) return true;
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  return source === "gitee"
    ? host === "gitee.com" &&
        url.pathname.startsWith("/yankelong/Moxie/releases/download/")
    : host === "github.com" &&
        url.pathname.startsWith("/kelongyan/Moxie/releases/download/");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeVersion(value: string): string {
  return value.trim().replace(/^v/i, "");
}

function isPrerelease(version: string): boolean {
  return versionParts(version).pre.length > 0;
}

function assetsOf(release: ReleaseRecord): ReleaseAsset[] {
  return Array.isArray(release.assets)
    ? release.assets.filter(
        (asset): asset is ReleaseAsset =>
          isRecord(asset) && typeof asset.name === "string",
      )
    : [];
}

function windowsInstaller(release: ReleaseRecord): ReleaseAsset | null {
  const assets = assetsOf(release);
  const exe = assets.filter(
    (asset) =>
      typeof asset.name === "string" &&
      /\.exe$/i.test(asset.name) &&
      !/\.(?:sha256|sig|blockmap)$/i.test(asset.name),
  );
  return (
    exe.find((asset) => /moxie.*setup\.exe$/i.test(String(asset.name))) ??
    exe.find((asset) => /setup\.exe$/i.test(String(asset.name))) ??
    null
  );
}

function digestOf(asset: ReleaseAsset): string | null {
  if (typeof asset.sha256 === "string" && SHA256.test(asset.sha256))
    return asset.sha256.toLowerCase();
  if (typeof asset.digest !== "string") return null;
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest.trim());
  return digest ? digest[1].toLowerCase() : null;
}

/** The Release body as a user-facing note: no repeated H1, and no attachment
 *  table/checksum block that the app's own dialog already handles. */
export function sanitizeReleaseNotes(notes: string): string {
  const normalized = notes.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return "";
  const withoutH1 = normalized.replace(/^\s*#\s+[^\n]*(?:\n|$)/, "");
  const withoutLeadingDivider = withoutH1.replace(
    /^\s*(?:-{3,}|\*{3,}|_{3,})\s*\n?/,
    "",
  );
  const cut = withoutLeadingDivider.search(
    /(?:^|\n)\s*#{1,4}\s*(?:📦\s*)?(?:安装包与校验信息|installers?(?:\s+and|\s*&\s*)checksums?|downloads?(?:\s+and|\s*&\s*)checksums?)/i,
  );
  return (
    cut >= 0 ? withoutLeadingDivider.slice(0, cut) : withoutLeadingDivider
  )
    .replace(/(?:\n\s*(?:-{3,}|\*{3,}|_{3,}))+\s*$/, "")
    .trim();
}

/** The Windows installer and its hash/sidecar for one release record. Invalid
 *  or non-Windows releases return null, so a bad asset can be skipped safely. */
export function parseRelease(
  release: ReleaseRecord,
  source: UpdateSource,
): ParsedRelease | null {
  return parseReleaseRecord(release, source);
}

function parseReleaseRecord(
  release: ReleaseRecord,
  source?: UpdateSource,
): ParsedRelease | null {
  if (typeof release.tag_name !== "string") return null;
  const version = normalizeVersion(release.tag_name);
  try {
    versionParts(version);
  } catch {
    return null;
  }
  const installer = windowsInstaller(release);
  if (!installer || !safeForSource(installer.browser_download_url, source))
    return null;
  const downloadUrl = installer.browser_download_url;
  const assets = assetsOf(release);
  const sidecar = assets.find(
    (asset) =>
      typeof asset.name === "string" &&
      asset.name.toLowerCase() ===
        `${String(installer.name).toLowerCase()}.sha256`,
  );
  const sha256Url =
    sidecar && safeForSource(sidecar.browser_download_url, source)
      ? sidecar.browser_download_url
      : null;
  const body =
    typeof release.body === "string" ? sanitizeReleaseNotes(release.body) : "";
  return {
    version,
    notes: body || null,
    downloadUrl,
    sha256: digestOf(installer),
    sha256Url,
  };
}

function releaseList(raw: unknown): ReleaseRecord[] {
  const list = Array.isArray(raw) ? raw : isRecord(raw) ? [raw] : [];
  return list.filter(
    (item): item is ReleaseRecord =>
      isRecord(item) && typeof item.tag_name === "string",
  );
}

/** Pick the highest eligible release for the channel. Stable releases never
 *  include a prerelease tag; beta includes both. `backToStable` is the one
 *  explicit exception that may offer an older stable release to a prerelease
 *  install. */
export function selectLatestRelease(
  raw: unknown,
  channel: UpdateChannel,
  currentVersion: string,
  backToStable = false,
  source?: UpdateSource,
): ReleaseRecord | null {
  const current = normalizeVersion(currentVersion);
  const currentIsPrerelease = isPrerelease(current);
  if (backToStable && !currentIsPrerelease) return null;

  const candidates: { release: ReleaseRecord; version: string }[] = [];
  for (const release of releaseList(raw)) {
    if (release.draft === true) continue;
    const version = normalizeVersion(release.tag_name);
    let prerelease: boolean;
    try {
      prerelease = isPrerelease(version);
    } catch {
      continue;
    }
    if (backToStable && prerelease) continue;
    if (channel === "stable" && (release.prerelease === true || prerelease))
      continue;
    if (!parseReleaseRecord(release, source)) continue;
    if (backToStable) {
      candidates.push({ release, version });
      continue;
    }
    try {
      if (compareVersions(version, current) > 0)
        candidates.push({ release, version });
    } catch {
      // A release with a malformed version is skipped, not fatal.
    }
  }
  const winner = candidates.sort((a, b) =>
    compareVersions(b.version, a.version),
  )[0]?.release;
  return winner ?? null;
}

/** Build the UI-facing check result from a raw release list. */
export function checkRelease(
  raw: unknown,
  channel: UpdateChannel,
  currentVersion: string,
  source: UpdateSource,
  backToStable = false,
): UpdateInfo | null {
  const release = selectLatestRelease(
    raw,
    channel,
    currentVersion,
    backToStable,
    source,
  );
  if (!release) return null;
  const parsed = parseRelease(release, source);
  if (!parsed) return null;
  return {
    hasUpdate: backToStable
      ? parsed.version !== normalizeVersion(currentVersion)
      : compareVersions(parsed.version, currentVersion) > 0,
    currentVersion: normalizeVersion(currentVersion),
    latestVersion: parsed.version,
    notes: parsed.notes,
    downloadUrl: parsed.downloadUrl,
    sha256: parsed.sha256,
    sha256Url: parsed.sha256Url,
    source,
  };
}
