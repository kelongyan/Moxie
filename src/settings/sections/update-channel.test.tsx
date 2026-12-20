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
import { resolveStrings } from "../../i18n/strings";
import { appVersion } from "../../platform/app-info";
import type { UpdateInfo } from "../../platform/updater";
import type {
  UpdateChannel,
  UpdateSource,
} from "../../platform/update-channel";
import { DEFAULT_SETTINGS } from "../../prefs/settings-types";
import type {
  UpdateCheckResult,
  UpdateCheckState,
} from "../../app/useAppUpdate";
import {
  UpdateButton,
  UpdateChannelRow,
  UpdateSourceRow,
} from "./update-controls";

const mock = vi.hoisted(() => {
  const check = vi.fn<
    (manual?: boolean, backToStable?: boolean) => Promise<UpdateCheckResult>
  >(async () => ({ status: "none" }));
  const openDialog = vi.fn();
  return {
    settings: {
      updateChannel: "stable" as UpdateChannel,
      updateSource: "gitee" as UpdateSource,
    },
    setSettings: vi.fn(),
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
vi.mock("../../platform/app-info", () => ({ appVersion: vi.fn() }));
vi.mock("../../prefs/SettingsContext", () => ({
  useSettings: () => ({
    settings: mock.settings,
    setSettings: mock.setSettings,
  }),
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
  mock.settings.updateChannel = "stable";
  mock.settings.updateSource = "gitee";
  mock.setSettings.mockReset();
  mock.appUpdate.update = null;
  mock.appUpdate.checking = false;
  mock.appUpdate.checkState = "idle";
  mock.appUpdate.error = null;
  mock.appUpdate.selfUpdate = true;
  mock.appUpdate.check.mockReset().mockResolvedValue({ status: "none" });
  mock.appUpdate.openDialog.mockReset();
  vi.mocked(appVersion).mockReset().mockResolvedValue("1.4.0");
});

afterEach(cleanup);

describe("update source and channel controls", () => {
  it("defaults to Gitee and saves a GitHub source choice", () => {
    expect(DEFAULT_SETTINGS.updateSource).toBe("gitee");
    mock.settings.updateSource = DEFAULT_SETTINGS.updateSource;

    render(<UpdateSourceRow t={t} />);
    const trigger = screen.getByRole("combobox", {
      name: t.updateSourceLabel,
    });
    expect(trigger).toHaveTextContent(t.updateSourceGitee);
    expect(screen.getByText(t.updateSourceHint)).toBeInTheDocument();

    fireEvent.click(trigger);
    expect(
      screen.getByRole("option", { name: t.updateSourceGitee }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByRole("option", { name: t.updateSourceGitHub }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: t.updateSourceGitHub }));
    expect(mock.setSettings).toHaveBeenCalledWith({ updateSource: "github" });
  });

  it("offers Stable and Beta and saves the channel choice", async () => {
    expect(DEFAULT_SETTINGS.updateChannel).toBe("stable");
    render(<UpdateChannelRow t={t} />);

    const trigger = screen.getByRole("combobox", {
      name: t.updateChannelLabel,
    });
    expect(trigger).toHaveTextContent(t.updateChannelStable);
    fireEvent.click(trigger);
    expect(
      screen.getByRole("option", { name: t.updateChannelStable }),
    ).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("option", { name: t.updateChannelBeta }));
    expect(mock.setSettings).toHaveBeenCalledWith({ updateChannel: "beta" });
    await waitFor(() => expect(appVersion).toHaveBeenCalled());
  });

  it("offers a beta install the way back to Stable and reports when none exists", async () => {
    vi.mocked(appVersion).mockResolvedValue("1.4.0-beta.1");
    mock.appUpdate.check.mockResolvedValue({ status: "none" });
    render(<UpdateChannelRow t={t} />);

    const button = await screen.findByRole("button", {
      name: t.backToStableButton,
    });
    expect(
      screen.getByText(t.backToStableHint.replace("{version}", "1.4.0-beta.1")),
    ).toBeInTheDocument();
    fireEvent.click(button);

    expect(await screen.findByRole("status")).toHaveTextContent(
      t.backToStableNone,
    );
    expect(mock.appUpdate.check).toHaveBeenCalledWith(true, true);
  });

  it("reports rollback errors and busy checks instead of claiming none exists", async () => {
    vi.mocked(appVersion).mockResolvedValue("1.4.0-beta.1");
    mock.appUpdate.check.mockResolvedValueOnce({
      status: "error",
      error: new Error("offline"),
    });
    render(<UpdateChannelRow t={t} />);
    fireEvent.click(
      await screen.findByRole("button", { name: t.backToStableButton }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(t.updateFailed);
    cleanup();

    mock.appUpdate.check.mockResolvedValueOnce({ status: "busy" });
    render(<UpdateChannelRow t={t} />);
    fireEvent.click(
      await screen.findByRole("button", { name: t.backToStableButton }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      t.updateChecking,
    );
  });

  it("does not offer a rollback on the Beta channel", async () => {
    mock.settings.updateChannel = "beta";
    vi.mocked(appVersion).mockResolvedValue("1.4.0-beta.1");
    render(<UpdateChannelRow t={t} />);

    expect(
      await screen.findByRole("combobox", { name: t.updateChannelLabel }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: t.backToStableButton }),
    ).toBeNull();
  });

  it("does not offer a rollback from a stable install", async () => {
    vi.mocked(appVersion).mockResolvedValue("1.4.0");
    render(<UpdateChannelRow t={t} />);

    await waitFor(() => expect(appVersion).toHaveBeenCalled());
    expect(
      screen.queryByRole("button", { name: t.backToStableButton }),
    ).toBeNull();
  });

  it("hides the source and channel controls in a package-manager build", () => {
    mock.appUpdate.selfUpdate = false;
    const { container } = render(
      <>
        <UpdateSourceRow t={t} />
        <UpdateChannelRow t={t} />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
    expect(appVersion).not.toHaveBeenCalled();
  });
});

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

    expect(screen.getByRole("status")).toHaveTextContent(
      `${t.updateAvailable} v1.5.0`,
    );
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
