import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { appVersion } from "./app-info";
import type { ReleaseRecord } from "./update-feed";
import {
  checkForUpdate,
  dismissUpdatePrompt,
  downloadUpdate,
  launchInstallerAndExit,
  shouldShowUpdatePrompt,
  UPDATE_DISMISSED_KEY,
  type DownloadEvent,
  type DownloadResult,
} from "./updater";

const native = vi.hoisted(() => ({
  channels: [] as Array<{
    onmessage: ((event: unknown) => void) | null;
  }>,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
  Channel: class {
    onmessage: ((event: unknown) => void) | null = null;
    constructor() {
      native.channels.push(this);
    }
  },
}));
vi.mock("./app-info", () => ({ appVersion: vi.fn() }));

const HASH = "a".repeat(64);
const INSTALLER_URL =
  "https://gitee.com/yankelong/Moxie/releases/download/v1.3.13/Moxie_1.3.13_x64-setup.exe";
const SIDECAR_URL = `${INSTALLER_URL}.sha256`;

function release(
  tag: string,
  source: "gitee" | "github",
  prerelease = false,
): ReleaseRecord {
  const version = tag.replace(/^v/, "");
  const name = `Moxie_${version}_x64-setup.exe`;
  const base =
    source === "gitee"
      ? "https://gitee.com/yankelong/Moxie/releases/download"
      : "https://github.com/kelongyan/Moxie/releases/download";
  return {
    tag_name: tag,
    prerelease,
    body: `# Moxie ${tag}\n\n### Fixed\n\n- A bug.\n\n## 安装包与校验信息\n\n| File | SHA256 |`,
    assets: [
      {
        name,
        browser_download_url: `${base}/${tag}/${name}`,
        ...(source === "github" ? { digest: `sha256:${HASH}` } : {}),
      },
    ],
  };
}

function giteeWithSidecar(tag: string, prerelease = false): ReleaseRecord {
  const record = release(tag, "gitee", prerelease);
  const [installer] = record.assets ?? [];
  if (!installer) throw new Error("missing installer fixture");
  return {
    ...record,
    assets: [
      installer,
      {
        name: `${String(installer.name)}.sha256`,
        browser_download_url: `${String(installer.browser_download_url)}.sha256`,
      },
    ],
  };
}

function memoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear() {
      entries.clear();
    },
    getItem(key) {
      return entries.get(key) ?? null;
    },
    key(index) {
      return [...entries.keys()][index] ?? null;
    },
    removeItem(key) {
      entries.delete(key);
    },
    setItem(key, value) {
      entries.set(key, value);
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  native.channels.length = 0;
  vi.mocked(invoke).mockReset();
  vi.mocked(isTauri).mockReset().mockReturnValue(true);
  vi.mocked(appVersion).mockReset().mockResolvedValue("1.3.12");
});

describe("checking for updates", () => {
  it("checks Gitee first and reads its SHA-256 sidecar", async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "fetch_update_releases")
        return JSON.stringify([giteeWithSidecar("v1.3.13")]);
      if (command === "fetch_update_text")
        return `${HASH}  Moxie_1.3.13_x64-setup.exe`;
      throw new Error(`unexpected command: ${command}`);
    });

    const found = await checkForUpdate({
      channel: "stable",
      source: "gitee",
    });

    expect(found).toMatchObject({
      source: "gitee",
      currentVersion: "1.3.12",
      latestVersion: "1.3.13",
      sha256: HASH,
    });
    expect(invoke).toHaveBeenNthCalledWith(1, "fetch_update_releases", {
      source: "gitee",
    });
    expect(invoke).toHaveBeenNthCalledWith(2, "fetch_update_text", {
      url: SIDECAR_URL,
    });
  });

  it("falls back to GitHub when the Gitee request fails", async () => {
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command !== "fetch_update_releases")
        throw new Error(`unexpected command: ${command}`);
      const source = (args as { source?: string } | undefined)?.source;
      if (source === "gitee") throw new Error("Gitee unavailable");
      if (source === "github")
        return JSON.stringify([release("v1.3.13", "github")]);
      throw new Error(`unexpected source: ${source}`);
    });

    const found = await checkForUpdate({
      channel: "stable",
      source: "gitee",
    });

    expect(found).toMatchObject({
      source: "github",
      latestVersion: "1.3.13",
      sha256: HASH,
    });
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["fetch_update_releases", { source: "gitee" }],
      ["fetch_update_releases", { source: "github" }],
    ]);
  });

  it("falls back to GitHub when Gitee lags behind", async () => {
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command !== "fetch_update_releases")
        throw new Error(`unexpected command: ${command}`);
      const source = (args as { source?: string } | undefined)?.source;
      if (source === "gitee")
        return JSON.stringify([release("v1.3.12", "gitee")]);
      if (source === "github")
        return JSON.stringify([release("v1.3.13", "github")]);
      throw new Error(`unexpected source: ${source}`);
    });

    const found = await checkForUpdate({
      channel: "stable",
      source: "gitee",
    });

    expect(found).toMatchObject({
      source: "github",
      latestVersion: "1.3.13",
    });
    expect(invoke).toHaveBeenNthCalledWith(1, "fetch_update_releases", {
      source: "gitee",
    });
    expect(invoke).toHaveBeenNthCalledWith(2, "fetch_update_releases", {
      source: "github",
    });
  });

  it("keeps the newer release when both mirrors work", async () => {
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "fetch_update_text") return HASH;
      if (command !== "fetch_update_releases")
        throw new Error(`unexpected command: ${command}`);
      const source = (args as { source?: string } | undefined)?.source;
      return JSON.stringify([
        source === "gitee"
          ? giteeWithSidecar("v1.3.13")
          : release("v1.3.14", "github"),
      ]);
    });

    const found = await checkForUpdate({ channel: "stable", source: "gitee" });
    expect(found).toMatchObject({ source: "github", latestVersion: "1.3.14" });
  });

  it("treats a mirror that answered with no update as success after another fails", async () => {
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command !== "fetch_update_releases")
        throw new Error(`unexpected command: ${command}`);
      const source = (args as { source?: string } | undefined)?.source;
      if (source === "gitee") throw new Error("Gitee unavailable");
      return "[]";
    });

    await expect(
      checkForUpdate({ channel: "stable", source: "gitee" }),
    ).resolves.toBeNull();
  });

  it("forces the stable channel when rolling back from a prerelease", async () => {
    vi.mocked(appVersion).mockResolvedValue("1.4.0-beta.1");
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "fetch_update_releases")
        return JSON.stringify([
          giteeWithSidecar("v1.4.0-rc.1", true),
          giteeWithSidecar("v1.3.12"),
        ]);
      if (command === "fetch_update_text")
        return `${HASH}  Moxie_1.3.12_x64-setup.exe`;
      throw new Error(`unexpected command: ${command}`);
    });

    const found = await checkForUpdate({
      channel: "beta",
      source: "gitee",
      backToStable: true,
    });

    expect(found).toMatchObject({
      source: "gitee",
      currentVersion: "1.4.0-beta.1",
      latestVersion: "1.3.12",
      hasUpdate: true,
    });
  });

  it("rejects a release without a checksum and falls back to the other source", async () => {
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "fetch_update_releases") {
        const source = (args as { source?: string } | undefined)?.source;
        return JSON.stringify([
          source === "gitee"
            ? release("v1.3.13", "gitee")
            : release("v1.3.13", "github"),
        ]);
      }
      throw new Error(`unexpected command: ${command}`);
    });

    const found = await checkForUpdate({
      channel: "stable",
      source: "gitee",
    });
    expect(found?.source).toBe("github");
    expect(found?.sha256).toBe(HASH);
  });

  it("rejects a malformed sidecar instead of truncating it", async () => {
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "fetch_update_releases") {
        const source = (args as { source?: string } | undefined)?.source;
        return JSON.stringify(
          source === "gitee" ? [giteeWithSidecar("v1.3.13")] : [],
        );
      }
      if (command === "fetch_update_text") return "a".repeat(65);
      throw new Error(`unexpected command: ${command}`);
    });

    await expect(
      checkForUpdate({ channel: "stable", source: "gitee" }),
    ).rejects.toThrow(/SHA-256/);
  });
});

describe("update prompt dismissal", () => {
  it("suppresses a dismissed version for the rest of that day only", () => {
    const storage = memoryStorage();
    expect(shouldShowUpdatePrompt("1.5.0", "2026-12-20", storage)).toBe(true);

    dismissUpdatePrompt("1.5.0", "2026-12-20", storage);
    expect(JSON.parse(storage.getItem(UPDATE_DISMISSED_KEY) ?? "{}")).toEqual({
      version: "1.5.0",
      date: "2026-12-20",
    });
    expect(shouldShowUpdatePrompt("1.5.0", "2026-12-20", storage)).toBe(false);
    expect(shouldShowUpdatePrompt("1.5.0", "2026-12-21", storage)).toBe(true);
    expect(shouldShowUpdatePrompt("1.5.1", "2026-12-20", storage)).toBe(true);

    storage.setItem(UPDATE_DISMISSED_KEY, "not json");
    expect(shouldShowUpdatePrompt("1.5.0", "2026-12-20", storage)).toBe(true);
  });
});

describe("downloading and installing", () => {
  it("forwards progress and cancels the native download request", async () => {
    let resolveDownload!: (result: DownloadResult) => void;
    vi.mocked(invoke).mockImplementation((command) => {
      if (command === "download_update_file")
        return new Promise<DownloadResult>((resolve) => {
          resolveDownload = resolve;
        });
      if (command === "cancel_update_download") return Promise.resolve();
      throw new Error(`unexpected command: ${command}`);
    });

    const controller = new AbortController();
    const progress = vi.fn<(event: DownloadEvent) => void>();
    const result = downloadUpdate(
      INSTALLER_URL,
      HASH,
      controller.signal,
      progress,
    );

    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        "download_update_file",
        expect.objectContaining({
          url: INSTALLER_URL,
          expectedSha256: HASH,
        }),
      ),
    );
    const downloadCall = vi
      .mocked(invoke)
      .mock.calls.find(([command]) => command === "download_update_file");
    const requestId = (downloadCall?.[1] as { requestId?: number } | undefined)
      ?.requestId;
    expect(requestId).toEqual(expect.any(Number));

    const channel = native.channels[0];
    channel?.onmessage?.({ phase: "connecting" });
    expect(progress).toHaveBeenCalledWith({ phase: "connecting" });

    controller.abort();
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("cancel_update_download", {
        requestId,
      }),
    );
    resolveDownload({ status: "cancelled" });
    await expect(result).resolves.toEqual({ status: "cancelled" });
  });

  it("launches the downloaded installer through Rust", async () => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    await launchInstallerAndExit("C:\\Temp\\Moxie_1.5.0_x64-setup.exe");
    expect(invoke).toHaveBeenCalledWith("launch_installer_and_exit", {
      installerPath: "C:\\Temp\\Moxie_1.5.0_x64-setup.exe",
    });
  });

  it("refuses to start a native download without a valid checksum", async () => {
    const controller = new AbortController();
    await expect(
      downloadUpdate(INSTALLER_URL, "not-a-hash", controller.signal, () => {}),
    ).rejects.toThrow(/SHA-256/);
    expect(invoke).not.toHaveBeenCalled();
  });
});
