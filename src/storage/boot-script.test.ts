// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";

// The boot script Rust injects before the app: what it puts on the first
// frame for an imported theme.

const BOOT_JS = readFileSync("src-tauri/src/boot.js", "utf8");
const THEME_CSS = "#write { color: rgb(1, 2, 3); }";
const CHROME = ":root { --ui-subtle: rgb(10, 20, 30) !important; }";

function boot(
  settings: Record<string, unknown>,
  themeCss: { light: string; dark: string | null } | null,
  uiState: Record<string, unknown> = {},
) {
  new Function(BOOT_JS)();
  (
    window as unknown as { __moxieBoot: (b: unknown, c: unknown) => void }
  ).__moxieBoot({ rev: 1, label: "main", uiState, settings }, themeCss);
}

const text = (id: string) => document.getElementById(id)?.textContent ?? null;
const mine = (theme: string, hasDark: boolean) => ({
  theme,
  themeId: "mine",
  userThemes: [{ id: "mine", name: "Mine", hasDark }],
  customCss: "#write {}",
});
const remembered = (overrides: object = {}) => ({
  themeChrome: {
    id: "mine",
    dark: false,
    sourceLength: THEME_CSS.length,
    css: CHROME,
    ...overrides,
  },
});

beforeEach(() => {
  document.head.replaceChildren();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-content-theme");
  document.documentElement.removeAttribute("data-user-theme");
  document.documentElement.removeAttribute("data-light-page");
});

describe("the boot script and an imported theme", () => {
  it("puts the variant for the appearance on the first frame, Typora's header rewritten, before the user's CSS", () => {
    boot(mine("dark", true), {
      light: THEME_CSS,
      dark: "#write thead th { color: rgb(4, 5, 6); }",
    });
    expect(text("moxie-custom-theme")).toBe(
      "#write tr[data-is-header] th { color: rgb(4, 5, 6); }",
    );
    expect(document.documentElement.getAttribute("data-user-theme")).toBe("");
    expect(document.head.lastElementChild?.id).toBe("moxie-user-css");
  });

  it("puts the chrome colours it remembers for this theme on the first frame", () => {
    boot(mine("light", false), { light: THEME_CSS, dark: null }, remembered());
    expect(text("moxie-imported-chrome")).toBe(CHROME);
  });

  it.each([
    ["another appearance", "dark", remembered()],
    ["a theme file that changed", "light", remembered({ sourceLength: 3 })],
    ["another theme", "light", remembered({ id: "other" })],
  ])(
    "keeps chrome colours remembered for %s off the first frame",
    (_name, theme, uiState) => {
      boot(mine(theme, false), { light: THEME_CSS, dark: null }, uiState);
      expect(text("moxie-imported-chrome")).toBeNull();
    },
  );

  it.each(["paper", "slate", "forest", "folio", "parchment"])(
    "never paints the withdrawn built-in theme %s on the first frame",
    (themeId) => {
      boot({ theme: "dark", themeId, userThemes: [] }, null);
      expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
      expect(document.documentElement.hasAttribute("data-content-theme")).toBe(
        false,
      );
      expect(document.documentElement.hasAttribute("data-user-theme")).toBe(
        false,
      );
    },
  );

  it("paints the Primer built-in on the first frame without theme CSS", () => {
    boot({ theme: "dark", themeId: "primer", userThemes: [] }, null);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.documentElement.getAttribute("data-content-theme")).toBe(
      "primer",
    );
    expect(document.documentElement.hasAttribute("data-user-theme")).toBe(
      false,
    );
  });
});
