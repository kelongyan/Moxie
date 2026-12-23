// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

// An install where Moxie AI isn't offered (an iOS App Store download in
// mainland China), as Rust's boot snapshot says.
async function withoutAi() {
  vi.resetModules();
  (window as unknown as { __BOOT__: unknown }).__BOOT__ = {
    settings: { moxieAi: true, enableAskAi: true },
    rev: 1,
    uiState: {},
    aiUnavailable: true,
  };
  return {
    normalise: await import("../prefs/settings-normalise"),
    pages: await import("../settings/settings-pages"),
    features: await import("../settings/moxie-ai"),
  };
}

afterEach(() => {
  delete (window as unknown as { __BOOT__?: unknown }).__BOOT__;
  vi.resetModules();
});

it("keeps the master switch off whatever was saved", async () => {
  const { normalise, features } = await withoutAi();
  for (const saved of [null, { moxieAi: true, enableAskAi: true }]) {
    const settings = normalise.normaliseSettings(saved);
    expect(settings.moxieAi).toBe(false);
    expect(features.aiFeatures(settings).chat).toBe(false);
  }
});

it("offers no Moxie AI page", async () => {
  const { pages } = await withoutAi();
  expect(pages.settingsPages().map((p) => p.id)).not.toContain("ai");
});

it("is offered everywhere else", async () => {
  vi.resetModules();
  const { hasMoxieAi } = await import("./capabilities");
  expect(hasMoxieAi).toBe(true);
});
