// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkChannel, selfUpdateAllowed } from "../platform/distribution";
import {
  checkForUpdate,
  dismissUpdatePrompt,
  shouldShowUpdatePrompt,
  type UpdateInfo,
  type UpdateSource,
} from "../platform/updater";

vi.mock("../platform/capabilities", () => ({ canAutoUpdate: true }));
vi.mock("../platform/distribution", () => ({
  selfUpdateAllowed: vi.fn(),
  checkChannel: vi.fn((channel: string, allowed: boolean) =>
    allowed ? channel : "stable",
  ),
}));
vi.mock("../platform/updater", () => ({
  checkForUpdate: vi.fn(),
  dismissUpdatePrompt: vi.fn(),
  shouldShowUpdatePrompt: vi.fn(),
}));

import { useAppUpdate, type UpdateCheckResult } from "./useAppUpdate";

const HASH = "a".repeat(64);

function updateInfo(
  latestVersion = "1.5.0",
  source: UpdateSource = "gitee",
): UpdateInfo {
  return {
    hasUpdate: true,
    currentVersion: "1.4.0",
    latestVersion,
    notes: "### Fixed\n\n- A bug.",
    downloadUrl:
      source === "gitee"
        ? `https://gitee.com/yankelong/Moxie/releases/download/v${latestVersion}/Moxie_${latestVersion}_x64-setup.exe`
        : `https://github.com/kelongyan/Moxie/releases/download/v${latestVersion}/Moxie_${latestVersion}_x64-setup.exe`,
    sha256: HASH,
    sha256Url: null,
    source,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.mocked(selfUpdateAllowed).mockResolvedValue(true);
  vi.mocked(checkChannel).mockImplementation((channel, allowed) =>
    allowed ? channel : "stable",
  );
  vi.mocked(shouldShowUpdatePrompt).mockReturnValue(true);
});

describe("useAppUpdate", () => {
  it("checks Gitee by default and opens the dialog for a manual update", async () => {
    const found = updateInfo();
    let finish!: (value: UpdateInfo | null) => void;
    vi.mocked(checkForUpdate).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );

    const { result } = renderHook(() => useAppUpdate("stable", "gitee"));
    let pending!: Promise<UpdateCheckResult>;
    act(() => {
      pending = result.current.check(true);
    });

    await waitFor(() => expect(checkForUpdate).toHaveBeenCalledTimes(1));
    expect(result.current.checking).toBe(true);
    expect(result.current.checkState).toBe("checking");
    expect(checkForUpdate).toHaveBeenCalledWith({
      channel: "stable",
      source: "gitee",
      backToStable: false,
    });

    await act(async () => {
      finish(found);
      await pending;
    });
    expect(result.current.checking).toBe(false);
    expect(result.current.checkState).toBe("idle");
    expect(result.current.update).toEqual(found);
    expect(result.current.dialogOpen).toBe(true);
  });

  it("reports when a manual check finds no update", async () => {
    vi.mocked(checkForUpdate).mockResolvedValue(null);
    const { result } = renderHook(() => useAppUpdate("stable", "gitee"));

    await act(async () => {
      await result.current.check(true);
    });

    expect(result.current.checkState).toBe("latest");
    expect(result.current.update).toBeNull();
    expect(result.current.dialogOpen).toBe(false);
  });

  it("shows manual check failures", async () => {
    vi.mocked(checkForUpdate).mockRejectedValue(
      new Error("update server unavailable"),
    );
    const { result } = renderHook(() => useAppUpdate("stable", "gitee"));

    await act(async () => {
      await result.current.check(true);
    });

    expect(result.current.checkState).toBe("error");
    expect(result.current.error).toContain("update server unavailable");
    expect(result.current.checking).toBe(false);
  });

  it("keeps background check failures silent", async () => {
    vi.mocked(checkForUpdate).mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useAppUpdate("stable", "gitee"));

    await act(async () => {
      await result.current.check(false);
    });

    expect(result.current.checkState).toBe("idle");
    expect(result.current.error).toBeNull();
    expect(result.current.update).toBeNull();
    expect(result.current.dialogOpen).toBe(false);
  });

  it("opens automatic prompts unless dismissed today, but always opens a manual check", async () => {
    const found = updateInfo();
    vi.mocked(checkForUpdate).mockResolvedValue(found);
    vi.mocked(shouldShowUpdatePrompt)
      .mockReturnValueOnce(true)
      .mockReturnValue(false);
    const { result } = renderHook(() => useAppUpdate("stable", "gitee"));

    await act(async () => {
      await result.current.check(false);
    });
    expect(shouldShowUpdatePrompt).toHaveBeenCalledWith("1.5.0");
    expect(result.current.dialogOpen).toBe(true);

    act(() => result.current.closeDialog());
    expect(dismissUpdatePrompt).toHaveBeenCalledWith("1.5.0");
    expect(result.current.dialogOpen).toBe(false);

    await act(async () => {
      await result.current.check(false);
    });
    expect(shouldShowUpdatePrompt).toHaveBeenCalledTimes(2);
    expect(result.current.dialogOpen).toBe(false);

    await act(async () => {
      await result.current.check(true);
    });
    expect(result.current.dialogOpen).toBe(true);
  });

  it("asks for an older stable release when rolling back", async () => {
    const stable = updateInfo("1.3.12");
    vi.mocked(checkForUpdate).mockResolvedValue(stable);
    const { result } = renderHook(() => useAppUpdate("stable", "gitee"));

    await act(async () => {
      await result.current.check(true, true);
    });

    expect(checkForUpdate).toHaveBeenCalledWith({
      channel: "stable",
      source: "gitee",
      backToStable: true,
    });
    expect(result.current.update).toEqual(stable);
    expect(result.current.dialogOpen).toBe(true);
  });

  it("uses the stable channel and never opens the dialog in a package-manager build", async () => {
    vi.mocked(selfUpdateAllowed).mockResolvedValue(false);
    const found = updateInfo("1.5.0", "github");
    vi.mocked(checkForUpdate).mockResolvedValue(found);
    const { result } = renderHook(() => useAppUpdate("beta", "github"));

    await act(async () => {
      await result.current.check(true);
    });

    expect(checkChannel).toHaveBeenCalledWith("beta", false);
    expect(checkForUpdate).toHaveBeenCalledWith({
      channel: "stable",
      source: "github",
      backToStable: false,
    });
    expect(result.current.selfUpdate).toBe(false);
    expect(result.current.update).toEqual(found);
    expect(result.current.dialogOpen).toBe(false);
  });

  it("lets a manual check supersede an in-flight background check", async () => {
    const background = updateInfo("1.5.0");
    const manual = updateInfo("1.6.0");
    const finish: ((value: UpdateInfo | null) => void)[] = [];
    vi.mocked(checkForUpdate).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish.push(resolve);
        }),
    );
    const { result } = renderHook(() => useAppUpdate("stable", "gitee"));

    let first!: Promise<UpdateCheckResult>;
    act(() => {
      first = result.current.check(false);
    });
    await waitFor(() => expect(finish).toHaveLength(1));

    let second!: Promise<UpdateCheckResult>;
    act(() => {
      second = result.current.check(true);
    });
    await waitFor(() => expect(finish).toHaveLength(2));
    await act(async () => {
      finish[1]!(manual);
      await second;
    });
    expect(result.current.update?.latestVersion).toBe("1.6.0");

    await act(async () => {
      finish[0]!(background);
      await first;
    });
    expect(result.current.update?.latestVersion).toBe("1.6.0");
    expect(result.current.dialogOpen).toBe(true);
  });

  it("reports busy for overlapping manual checks", async () => {
    let finish!: (value: UpdateInfo | null) => void;
    vi.mocked(checkForUpdate).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { result } = renderHook(() => useAppUpdate("stable", "gitee"));

    let first!: Promise<UpdateCheckResult>;
    act(() => {
      first = result.current.check(true);
    });
    await waitFor(() => expect(checkForUpdate).toHaveBeenCalledTimes(1));
    await expect(result.current.check(true)).resolves.toEqual({
      status: "busy",
    });
    await act(async () => {
      finish(null);
      await first;
    });
  });

  it("ignores an old response after the source changes", async () => {
    let finish!: (value: UpdateInfo | null) => void;
    vi.mocked(checkForUpdate).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { result, rerender } = renderHook(
      ({ source }: { source: UpdateSource }) => useAppUpdate("stable", source),
      { initialProps: { source: "gitee" as UpdateSource } },
    );

    let pending!: Promise<UpdateCheckResult>;
    act(() => {
      pending = result.current.check(true);
    });
    await waitFor(() => expect(checkForUpdate).toHaveBeenCalledTimes(1));
    rerender({ source: "github" });
    await act(async () => {
      finish(updateInfo("1.6.0"));
      await pending;
    });
    expect(result.current.update).toBeNull();
    expect(result.current.dialogOpen).toBe(false);
    expect(result.current.checkState).toBe("idle");
  });

  it("does not pop an automatic dialog over another modal", async () => {
    const modal = document.createElement("div");
    modal.setAttribute("aria-modal", "true");
    document.body.append(modal);
    vi.mocked(checkForUpdate).mockResolvedValue(updateInfo("1.6.0"));
    const { result } = renderHook(() => useAppUpdate("stable", "gitee"));

    await act(async () => {
      await result.current.check(false);
    });
    expect(result.current.update?.latestVersion).toBe("1.6.0");
    expect(result.current.dialogOpen).toBe(false);
    modal.remove();
  });
});
