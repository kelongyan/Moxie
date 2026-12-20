import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { appVersion } from "./app-info";
import {
  checkRelease,
  compareVersions,
  isSafeReleaseUrl,
  type UpdateInfo,
  type UpdateSource,
} from "./update-feed";
import type { UpdateChannel } from "./update-channel";

const RELEASE_APIS: Record<UpdateSource, string> = {
  gitee: "https://gitee.com/api/v5/repos/yankelong/Moxie/releases?per_page=100",
  github: "https://api.github.com/repos/kelongyan/Moxie/releases?per_page=100",
};

export type DownloadEvent =
  | { phase: "connecting" }
  | {
      phase: "downloading";
      downloadedBytes: number;
      totalBytes: number;
      speedBps: number;
    }
  | { phase: "verifying" };

export type DownloadResult =
  | { status: "ready"; installerPath: string; verified: boolean }
  | { status: "cancelled" };

let nextDownloadRequestId = 0;

function sourceOrder(source: UpdateSource): UpdateSource[] {
  return source === "gitee" ? ["gitee", "github"] : ["github", "gitee"];
}

async function fetchReleaseList(source: UpdateSource): Promise<unknown> {
  if (isTauri()) {
    const text = await invoke<string>("fetch_update_releases", { source });
    return JSON.parse(text);
  }
  const response = await fetch(RELEASE_APIS[source], {
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`更新请求失败（HTTP ${response.status}）`);
  return response.json();
}

async function fetchSidecar(url: string): Promise<string> {
  if (!isSafeReleaseUrl(url)) throw new Error("校验文件地址不合法");
  if (isTauri()) return invoke<string>("fetch_update_text", { url });
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok)
    throw new Error(`校验文件请求失败（HTTP ${response.status}）`);
  return response.text();
}

async function sha256Of(info: UpdateInfo): Promise<string | null> {
  if (info.sha256) return info.sha256;
  if (!info.sha256Url) return null;
  try {
    const text = await fetchSidecar(info.sha256Url);
    return (
      /^\s*([0-9a-f]{64})(?:\s|$)/im.exec(text)?.[1]?.toLowerCase() ?? null
    );
  } catch {
    return null;
  }
}

/**
 * Check the selected source first, then the other release mirror. Gitee is
 * the default source; a failed or lagging mirror never blocks GitHub.
 */
export async function checkForUpdate({
  channel,
  source,
  backToStable = false,
}: {
  channel: UpdateChannel;
  source: UpdateSource;
  backToStable?: boolean;
}): Promise<UpdateInfo | null> {
  const current = await appVersion();
  if (!current) throw new Error("无法读取当前版本");
  let lastError: unknown = null;
  let succeeded = false;
  let invalidCandidate = false;
  const updates: UpdateInfo[] = [];
  for (const candidate of sourceOrder(source)) {
    try {
      const raw = await fetchReleaseList(candidate);
      const found = checkRelease(
        raw,
        backToStable ? "stable" : channel,
        current,
        candidate,
        backToStable,
      );
      if (!found) {
        succeeded = true;
        continue;
      }
      const sha256 = await sha256Of(found);
      if (!sha256 || !/^[0-9a-f]{64}$/i.test(sha256)) {
        lastError = new Error(`${candidate} 发布缺少有效的 SHA-256 校验值`);
        invalidCandidate = true;
        continue;
      }
      succeeded = true;
      updates.push({ ...found, sha256 });
    } catch (error) {
      lastError = error;
    }
  }
  if (updates.length > 0) {
    return updates.reduce((best, item) =>
      compareVersions(item.latestVersion, best.latestVersion) > 0 ? item : best,
    );
  }
  if (invalidCandidate && lastError) throw lastError;
  if (succeeded) return null;
  if (lastError) throw lastError;
  return null;
}

function waitForMockProgress(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, 150);
    signal.addEventListener("abort", finish, { once: true });
  });
}

export async function downloadUpdate(
  url: string,
  expectedSha256: string,
  signal: AbortSignal,
  onProgress: (event: DownloadEvent) => void,
): Promise<DownloadResult> {
  if (!isSafeReleaseUrl(url)) throw new Error("下载地址不合法");
  const hash = expectedSha256.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash))
    throw new Error("发布缺少有效的 SHA-256 校验值，已拒绝下载");
  if (signal.aborted) return { status: "cancelled" };
  if (!isTauri()) {
    const totalBytes = 9 * 1024 * 1024;
    onProgress({ phase: "connecting" });
    await waitForMockProgress(signal);
    if (signal.aborted) return { status: "cancelled" };
    for (let step = 1; step <= 20; step += 1) {
      await waitForMockProgress(signal);
      if (signal.aborted) return { status: "cancelled" };
      onProgress({
        phase: "downloading",
        downloadedBytes: (totalBytes * step) / 20,
        totalBytes,
        speedBps: 2.8 * 1024 * 1024,
      });
    }
    onProgress({ phase: "verifying" });
    await waitForMockProgress(signal);
    return signal.aborted
      ? { status: "cancelled" }
      : {
          status: "ready",
          installerPath: "C:\\MockPath\\Moxie_update_setup.exe",
          verified: true,
        };
  }
  const requestId = ++nextDownloadRequestId;
  const channel = new Channel<DownloadEvent>();
  let registered = false;
  let cancelSent = false;
  let finished = false;
  const cancel = () => {
    if (!registered || cancelSent) return;
    cancelSent = true;
    void invoke("cancel_update_download", { requestId }).catch(() => {
      // The download command's result is authoritative.
    });
  };
  channel.onmessage = (event) => {
    if (finished) return;
    registered = true;
    if (signal.aborted) cancel();
    else onProgress(event);
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await invoke<DownloadResult>("download_update_file", {
      requestId,
      url,
      expectedSha256: hash,
      onProgress: channel,
    });
  } finally {
    finished = true;
    signal.removeEventListener("abort", cancel);
  }
}

export async function launchInstallerAndExit(
  installerPath: string,
): Promise<void> {
  if (!isTauri()) {
    await new Promise((resolve) => window.setTimeout(resolve, 400));
    return;
  }
  await invoke("launch_installer_and_exit", { installerPath });
}

export async function prepareUpdateForInstall(): Promise<void> {
  if (!isTauri()) return;
  await invoke("prepare_update_for_install");
}

export async function acknowledgeUpdatePrepare(
  id: number,
  ok: boolean,
): Promise<void> {
  if (!isTauri()) return;
  await invoke("ack_update_prepare", { id, ok });
}

export async function openUpdateDownloadPage(url: string): Promise<void> {
  if (!isSafeReleaseUrl(url)) throw new Error("下载地址不合法");
  if (isTauri()) await invoke("open_web_link", { url });
  else window.open(url, "_blank", "noopener,noreferrer");
}

export type { UpdateInfo, UpdateSource } from "./update-feed";

export const UPDATE_DISMISSED_KEY = "moxie-update-dismissed";

export interface UpdateDismissedRecord {
  version: string;
  date: string;
}

function localDateKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function shouldShowUpdatePrompt(
  latestVersion: string,
  todayKey: string = localDateKey(new Date()),
  storage?: Storage,
): boolean {
  try {
    const target =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!target) return true;
    const raw = target.getItem(UPDATE_DISMISSED_KEY);
    if (!raw) return true;
    const record = JSON.parse(raw) as Partial<UpdateDismissedRecord>;
    if (record?.version === latestVersion && record?.date === todayKey)
      return false;
  } catch {
    // A blocked storage or malformed record never suppresses a reminder.
  }
  return true;
}

export function dismissUpdatePrompt(
  version: string,
  todayKey: string = localDateKey(new Date()),
  storage?: Storage,
): void {
  try {
    const target =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!target) return;
    target.setItem(
      UPDATE_DISMISSED_KEY,
      JSON.stringify({
        version,
        date: todayKey,
      } satisfies UpdateDismissedRecord),
    );
  } catch {
    // Storage is optional; the prompt still closes for this session.
  }
}
