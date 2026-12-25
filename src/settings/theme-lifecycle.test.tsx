// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SettingsProvider, useSettings } from "../prefs/SettingsContext";
import { themes } from "../platform/ipc";
import { applyThemeChrome } from "../theme/theme-chrome";
import { AppearanceSync } from "../theme/apply-appearance";
vi.mock("../platform/ipc", () => ({
  ai: { setAiProxy: vi.fn().mockResolvedValue(null) },
  themes: { loadThemeCss: vi.fn() },
}));
vi.mock("../theme/theme-chrome", () => ({
  applyThemeChrome: vi.fn(),
  clearThemeChrome: () =>
    document.getElementById("moxie-imported-chrome")?.remove(),
}));
function Controls() {
  const { setSettings } = useSettings();
  return (
    <>
      <button onClick={() => setSettings({ themeId: "default" })}>
        Default
      </button>
      <button onClick={() => setSettings({ theme: "dark" })}>Dark</button>
      <button onClick={() => setSettings({ frostedTitleBar: true })}>
        Frost
      </button>
      <button onClick={() => setSettings({ frostedTitleBar: false })}>
        Opaque
      </button>
    </>
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    clear: () => saved.clear(),
    removeItem: (key: string) => saved.delete(key),
  });
  localStorage.setItem(
    "catvinci-settings",
    JSON.stringify({
      theme: "light",
      themeId: "sample",
      userThemes: [{ id: "sample", name: "Sample", hasDark: true }],
    }),
  );
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  document.getElementById("moxie-custom-theme")?.remove();
  document.getElementById("moxie-imported-chrome")?.remove();
  document.documentElement.removeAttribute("data-frosted-title-bar");
  document.documentElement.removeAttribute("data-content-theme");
  document.documentElement.removeAttribute("data-user-theme");
  document.documentElement.removeAttribute("data-theme");
});

it.each(["paper", "slate", "forest", "folio", "parchment"])(
  "falls back to default when settings name the removed built-in theme %s",
  async (themeId) => {
    localStorage.setItem(
      "catvinci-settings",
      JSON.stringify({ theme: "dark", themeId }),
    );
    render(
      <SettingsProvider>
        <AppearanceSync />
        <Controls />
      </SettingsProvider>,
    );
    await waitFor(() =>
      expect(localStorage.getItem("catvinci-settings")).toContain(
        '"themeId":"default"',
      ),
    );
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.documentElement.hasAttribute("data-content-theme")).toBe(
      false,
    );
    expect(document.documentElement.hasAttribute("data-user-theme")).toBe(
      false,
    );
  },
);

it("offers Default and Primer among built-in themes and still applies an imported theme", async () => {
  const { BUILTIN_CONTENT_THEMES } = await import("../theme/builtin-themes");
  expect(BUILTIN_CONTENT_THEMES.map((theme) => theme.id)).toEqual([
    "default",
    "primer",
  ]);

  vi.mocked(themes.loadThemeCss).mockResolvedValue("body { color: green; }");
  function ImportControl() {
    const { setSettings } = useSettings();
    return (
      <button
        onClick={() =>
          setSettings({
            themeId: "sample",
            userThemes: [{ id: "sample", name: "Sample", hasDark: true }],
          })
        }
      >
        Import
      </button>
    );
  }
  render(
    <SettingsProvider>
      <AppearanceSync />
      <Controls />
      <ImportControl />
    </SettingsProvider>,
  );
  fireEvent.click(screen.getByText("Import"));
  await waitFor(() =>
    expect(document.documentElement.hasAttribute("data-user-theme")).toBe(true),
  );
  fireEvent.click(screen.getByText("Default"));
  expect(document.getElementById("moxie-custom-theme")).toBeNull();
  expect(document.documentElement.hasAttribute("data-user-theme")).toBe(false);
});

it("switches between Default, Primer and an imported theme without mixing styles", async () => {
  vi.mocked(themes.loadThemeCss).mockResolvedValue("body { color: green; }");
  function ThemeButtons() {
    const { setSettings } = useSettings();
    return (
      <>
        <button onClick={() => setSettings({ themeId: "primer" })}>
          Primer
        </button>
        <button
          onClick={() =>
            setSettings({
              themeId: "sample",
              userThemes: [{ id: "sample", name: "Sample", hasDark: true }],
            })
          }
        >
          Sample
        </button>
      </>
    );
  }
  render(
    <SettingsProvider>
      <AppearanceSync />
      <Controls />
      <ThemeButtons />
    </SettingsProvider>,
  );
  const root = document.documentElement;
  vi.mocked(themes.loadThemeCss).mockClear();
  fireEvent.click(screen.getByText("Primer"));
  expect(root.getAttribute("data-content-theme")).toBe("primer");
  expect(root.hasAttribute("data-user-theme")).toBe(false);
  expect(themes.loadThemeCss).not.toHaveBeenCalled();

  fireEvent.click(screen.getByText("Sample"));
  await waitFor(() => expect(root.getAttribute("data-user-theme")).toBe(""));
  expect(root.hasAttribute("data-content-theme")).toBe(false);

  fireEvent.click(screen.getByText("Default"));
  expect(root.hasAttribute("data-content-theme")).toBe(false);
  expect(root.hasAttribute("data-user-theme")).toBe(false);
  expect(document.getElementById("moxie-custom-theme")).toBeNull();
});
it("puts the frosted title bar choice on the page, and takes it off again", () => {
  render(
    <SettingsProvider>
      <AppearanceSync />
      <Controls />
    </SettingsProvider>,
  );
  const root = document.documentElement;
  expect(root.hasAttribute("data-frosted-title-bar")).toBe(false);
  fireEvent.click(screen.getByText("Frost"));
  expect(root.getAttribute("data-frosted-title-bar")).toBe("");
  fireEvent.click(screen.getByText("Opaque"));
  expect(root.hasAttribute("data-frosted-title-bar")).toBe(false);
});
it("applies imported chrome and removes both styles on returning to default", async () => {
  vi.mocked(themes.loadThemeCss).mockResolvedValue("body { color: green; }");
  render(
    <SettingsProvider>
      <AppearanceSync />
      <Controls />
    </SettingsProvider>,
  );
  await waitFor(() =>
    expect(applyThemeChrome).toHaveBeenCalledWith(
      "body { color: green; }",
      false,
    ),
  );
  const derived = document.createElement("style");
  derived.id = "moxie-imported-chrome";
  document.head.appendChild(derived);
  fireEvent.click(screen.getByText("Default"));
  expect(document.getElementById("moxie-custom-theme")).toBeNull();
  expect(document.getElementById("moxie-imported-chrome")).toBeNull();
});
it("does not let a late light-theme response replace a newer dark selection", async () => {
  let resolveLight!: (css: string) => void;
  vi.mocked(themes.loadThemeCss).mockImplementation((_id, variant) =>
    variant === "light"
      ? new Promise((resolve) => {
          resolveLight = resolve;
        })
      : Promise.resolve("body { color: white; }"),
  );
  render(
    <SettingsProvider>
      <AppearanceSync />
      <Controls />
    </SettingsProvider>,
  );
  fireEvent.click(screen.getByText("Dark"));
  await waitFor(() =>
    expect(applyThemeChrome).toHaveBeenCalledWith(
      "body { color: white; }",
      true,
    ),
  );
  await act(async () => {
    resolveLight("body { color: black; }");
  });
  expect(document.getElementById("moxie-custom-theme")?.textContent).toBe(
    "body { color: white; }",
  );
  expect(applyThemeChrome).toHaveBeenCalledTimes(1);
});
it("does not restore an import after switching to a built-in theme", async () => {
  let finish!: (css: string) => void;
  vi.mocked(themes.loadThemeCss).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(
    <SettingsProvider>
      <AppearanceSync />
      <Controls />
    </SettingsProvider>,
  );
  fireEvent.click(screen.getByText("Default"));
  await act(async () => {
    finish("body { background: black; }");
  });
  expect(document.getElementById("moxie-custom-theme")).toBeNull();
  expect(applyThemeChrome).not.toHaveBeenCalled();
});
