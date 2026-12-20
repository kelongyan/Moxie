// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  UpdateCheckResult,
  UpdateCheckState,
} from "../../app/useAppUpdate";
import { resolveStrings } from "../../i18n/strings";
import type { UpdateInfo } from "../../platform/updater";
import { UpdateButton } from "./update-controls";

const mock = vi.hoisted(() => {
  const check = vi.fn<
    (manual?: boolean, backToStable?: boolean) => Promise<UpdateCheckResult>
  >(async () => ({ status: "none" }));
  const openDialog = vi.fn();
  return {
    appUpdate: {
      update: null as UpdateInfo | null,
      checking: false,
      checkState: "idle" as UpdateCheckState,
      error: null as string | null,
      selfUpdate: true,
      check,
      openDialog,
    },
  };
});

vi.mock("../../platform/capabilities", async (original) => ({
  ...(await original<object>()),
  canAutoUpdate: true,
}));
vi.mock("../update/AppUpdateContext", () => ({
  useAppUpdateContext: () => mock.appUpdate,
}));

const t = resolveStrings("en");

function updateInfo(latestVersion = "1.5.0"): UpdateInfo {
  return {
    hasUpdate: true,
    currentVersion: "1.4.0",
    latestVersion,
    notes: null,
    downloadUrl: `https://gitee.com/yankelong/Moxie/releases/download/v${latestVersion}/Moxie_${latestVersion}_x64-setup.exe`,
    sha256: "a".repeat(64),
    sha256Url: null,
    source: "gitee",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mock.appUpdate.update = null;
  mock.appUpdate.checking = false;
  mock.appUpdate.checkState = "idle";
  mock.appUpdate.error = null;
  mock.appUpdate.selfUpdate = true;
  mock.appUpdate.check.mockReset().mockResolvedValue({ status: "none" });
  mock.appUpdate.openDialog.mockReset();
});

afterEach(cleanup);

describe("the manual update button", () => {
  it("checks once when opened from Check for Updates", async () => {
    const { rerender } = render(<UpdateButton t={t} checkOnOpen />);

    await waitFor(() =>
      expect(mock.appUpdate.check).toHaveBeenCalledWith(true),
    );
    rerender(<UpdateButton t={t} checkOnOpen />);
    expect(mock.appUpdate.check).toHaveBeenCalledTimes(1);
  });

  it("opens the dialog for an available update", () => {
    mock.appUpdate.update = updateInfo();
    render(<UpdateButton t={t} />);

    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", {
        name: t.updateViewUpdate.replace("{version}", "1.5.0"),
      }),
    );
    expect(mock.appUpdate.openDialog).toHaveBeenCalledTimes(1);
    expect(mock.appUpdate.check).not.toHaveBeenCalled();
  });

  it("points package-manager users at their package manager", () => {
    mock.appUpdate.update = updateInfo();
    mock.appUpdate.selfUpdate = false;
    render(<UpdateButton t={t} />);

    expect(screen.getByRole("status")).toHaveTextContent(
      `${t.updateAvailable} v1.5.0 ${t.updateViaPackageManager}`,
    );
    fireEvent.click(screen.getByRole("button", { name: t.updateCheckButton }));
    expect(mock.appUpdate.check).toHaveBeenCalledWith(true);
    expect(mock.appUpdate.openDialog).not.toHaveBeenCalled();
  });

  it("shows checking, latest and error states", () => {
    mock.appUpdate.checking = true;
    const { rerender } = render(<UpdateButton t={t} />);
    expect(
      screen.getByRole("button", { name: t.updateChecking }),
    ).toBeDisabled();

    mock.appUpdate.checking = false;
    mock.appUpdate.checkState = "latest";
    rerender(<UpdateButton t={t} />);
    expect(screen.getByRole("status")).toHaveTextContent(t.updateLatest);

    mock.appUpdate.checkState = "error";
    mock.appUpdate.error = "offline";
    rerender(<UpdateButton t={t} />);
    expect(screen.getByRole("status")).toHaveTextContent(
      `${t.updateFailed} offline`,
    );
    expect(screen.getByRole("status")).toHaveClass("settings-error");
  });
});
