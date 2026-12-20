// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { useAppUpdate } from "../../app/useAppUpdate";
import { resolveStrings } from "../../i18n/strings";
import {
  downloadUpdate,
  launchInstallerAndExit,
  openUpdateDownloadPage,
  prepareUpdateForInstall,
  type DownloadEvent,
  type DownloadResult,
  type UpdateInfo,
} from "../../platform/updater";
import { flushPendingWrites } from "../../storage/pending-writes";
import { AppUpdateProvider } from "./AppUpdateContext";
import { UpdateDialogHost } from "./UpdateDialog";

const t = resolveStrings("en");

vi.mock("../../prefs/SettingsContext", () => ({
  useSettings: () => ({ t }),
}));
vi.mock("../../storage/pending-writes", () => ({
  flushPendingWrites: vi.fn(),
}));
vi.mock("../../platform/updater", () => ({
  downloadUpdate: vi.fn(),
  launchInstallerAndExit: vi.fn(),
  openUpdateDownloadPage: vi.fn(),
  prepareUpdateForInstall: vi.fn(),
}));

function updateInfo(overrides: Partial<UpdateInfo> = {}): UpdateInfo {
  return {
    hasUpdate: true,
    currentVersion: "1.4.0",
    latestVersion: "1.5.0",
    notes: "### Fixed\n\n- A bug.",
    downloadUrl:
      "https://gitee.com/yankelong/Moxie/releases/download/v1.5.0/Moxie_1.5.0_x64-setup.exe",
    sha256: "a".repeat(64),
    sha256Url: null,
    source: "gitee",
    ...overrides,
  };
}

function appUpdateValue(
  update: UpdateInfo,
  onClose: () => void,
): ReturnType<typeof useAppUpdate> {
  return {
    update,
    dialogOpen: true,
    checking: false,
    checkState: "idle",
    error: null,
    selfUpdate: true,
    check: async () => ({ status: "none" }),
    openDialog: vi.fn(),
    closeDialog: onClose,
    dismiss: onClose,
  };
}

function renderDialog(update = updateInfo()) {
  const onClose = vi.fn();
  render(
    <AppUpdateProvider value={appUpdateValue(update, onClose)}>
      <UpdateDialogHost />
    </AppUpdateProvider>,
  );
  return { update, onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(downloadUpdate).mockReset();
  vi.mocked(launchInstallerAndExit).mockReset().mockResolvedValue(undefined);
  vi.mocked(openUpdateDownloadPage).mockReset().mockResolvedValue(undefined);
  vi.mocked(prepareUpdateForInstall).mockReset().mockResolvedValue(undefined);
  vi.mocked(flushPendingWrites).mockReset().mockResolvedValue(undefined);
});

afterEach(cleanup);

describe("UpdateDialog", () => {
  it("downloads with progress, then cancels without installing", async () => {
    let signal!: AbortSignal;
    let progress!: (event: DownloadEvent) => void;
    let finish!: (result: DownloadResult) => void;
    vi.mocked(downloadUpdate).mockImplementation(
      (_url, _sha256, abortSignal, onProgress) => {
        signal = abortSignal;
        progress = onProgress;
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
    );
    const { update } = renderDialog();

    fireEvent.click(screen.getByRole("button", { name: t.updateDownload }));
    await waitFor(() => expect(downloadUpdate).toHaveBeenCalledTimes(1));
    expect(downloadUpdate).toHaveBeenCalledWith(
      update.downloadUrl,
      update.sha256,
      expect.any(AbortSignal),
      expect.any(Function),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      t.updatePhaseConnecting,
    );
    expect(
      screen.getByRole("button", { name: t.updateCancelDownload }),
    ).toHaveFocus();

    act(() => {
      progress({
        phase: "downloading",
        downloadedBytes: 5 * 1024 * 1024,
        totalBytes: 10 * 1024 * 1024,
        speedBps: 1024 * 1024,
      });
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      t.updatePhaseDownloading,
    );
    expect(screen.getByText("5.0 MB / 10.0 MB")).toBeInTheDocument();
    expect(screen.getByText("1.0 MB/s")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: t.updateProgress }),
    ).toHaveAttribute("aria-valuenow", "50");

    fireEvent.click(
      screen.getByRole("button", { name: t.updateCancelDownload }),
    );
    expect(signal.aborted).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent(
      t.updatePhaseCancelling,
    );
    expect(
      screen.getByRole("button", { name: t.updateCancelDownload }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: t.windowClose })).toBeDisabled();

    await act(async () => {
      finish({ status: "cancelled" });
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        t.updatePhaseCancelled,
      ),
    );
    expect(screen.getByText(t.updateDetailCancelled)).toBeInTheDocument();
    expect(launchInstallerAndExit).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: t.updateDownload }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: t.updateDownload }),
    ).toHaveFocus();
  });

  it("flushes pending writes before launching the installer", async () => {
    const calls: string[] = [];
    let finishFlush!: () => void;
    const installerPath = "C:\\Temp\\Moxie_1.5.0_x64-setup.exe";
    vi.mocked(downloadUpdate).mockResolvedValue({
      status: "ready",
      installerPath,
      verified: true,
    });
    vi.mocked(flushPendingWrites).mockImplementation(() => {
      calls.push("flush");
      return new Promise<void>((resolve) => {
        finishFlush = resolve;
      });
    });
    vi.mocked(prepareUpdateForInstall).mockImplementation(async () => {
      calls.push("prepare");
    });
    vi.mocked(launchInstallerAndExit).mockImplementation(async (path) => {
      calls.push(`launch:${path}`);
    });
    const { onClose } = renderDialog();

    fireEvent.click(screen.getByRole("button", { name: t.updateDownload }));
    expect(await screen.findByText(t.updateVerified)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(t.updatePhaseReady);
    expect(screen.getByText(t.updateDetailReady)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: t.updateInstallNow }));
    expect(screen.getByRole("status")).toHaveTextContent(
      t.updatePhaseLaunching,
    );
    expect(screen.getByRole("button", { name: t.windowClose })).toBeDisabled();
    expect(launchInstallerAndExit).not.toHaveBeenCalled();

    await waitFor(() => expect(flushPendingWrites).toHaveBeenCalledTimes(1));
    await act(async () => {
      finishFlush();
      await Promise.resolve();
    });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(calls).toEqual(["flush", "prepare", `launch:${installerPath}`]);
    expect(launchInstallerAndExit).toHaveBeenCalledWith(installerPath);
  });
});
