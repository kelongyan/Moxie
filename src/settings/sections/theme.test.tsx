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
import { ThemeSection } from "./theme";
import { exportDoc, fs, themes } from "../../platform/ipc";

const mock = vi.hoisted(() => ({
  setSettings: vi.fn(),
  settings: {
    theme: "system",
    frostedTitleBar: false,
    themeId: "user-test",
    userThemes: [{ id: "user-test", name: "Test", hasDark: false }],
    customCss: "",
  },
}));

vi.mock("../../prefs/SettingsContext", () => ({
  useSettings: () => mock,
  THEME_MODES: ["system", "light", "dark"],
}));

vi.mock("../../platform/ipc", () => ({
  fs: { openCssFileDialog: vi.fn(), writeTextFile: vi.fn() },
  themes: { deleteTheme: vi.fn(), saveThemeCss: vi.fn() },
  exportDoc: { exportSaveDialog: vi.fn(), revealInDir: vi.fn() },
}));

vi.mock("../../theme/theme-import", () => ({
  importThemeCss: vi.fn().mockResolvedValue("body{}"),
  saveUserTheme: vi.fn().mockResolvedValue({
    id: "imported",
    name: "Imported",
    hasDark: false,
  }),
  withUserTheme: (_themes: unknown[], theme: unknown) => [theme],
}));

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

describe("theme settings", () => {
  it("lists Default and Primer among built-in themes", () => {
    render(<ThemeSection t={resolveStrings("en")} />);
    const theme = screen.getByRole("combobox", { name: "Editor theme" });
    fireEvent.click(theme);
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Default",
      "Primer",
      "Test",
    ]);
  });

  it("offers named appearance choices with the current selection", () => {
    render(<ThemeSection t={resolveStrings("en")} />);
    expect(screen.getByRole("radio", { name: "Follow system" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(mock.setSettings).toHaveBeenCalledWith({ theme: "dark" });
  });

  it("offers a frosted title bar, off until chosen", () => {
    render(<ThemeSection t={resolveStrings("en")} />);
    const toggle = screen.getByRole("checkbox", {
      name: resolveStrings("en").frostedTitleBarLabel,
    });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(mock.setSettings).toHaveBeenCalledWith({ frostedTitleBar: true });
  });

  it("imports and exports theme files beside the picker", async () => {
    const t = resolveStrings("en");
    vi.mocked(fs.openCssFileDialog).mockResolvedValueOnce(null);
    render(<ThemeSection t={t} />);

    expect(
      screen.getByRole("button", { name: t.themeImportButton }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: t.themeExportButton }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: t.customCssLabel }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: t.themeImportButton }));
    await waitFor(() => expect(fs.openCssFileDialog).toHaveBeenCalled());
  });

  it("keeps the selected theme after deletion fails", async () => {
    vi.mocked(themes.deleteTheme).mockRejectedValueOnce(
      new Error("Read-only folder"),
    );
    render(<ThemeSection t={resolveStrings("en")} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: resolveStrings("en").themeDeleteButton,
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Read-only folder",
    );
    expect(mock.setSettings).not.toHaveBeenCalled();
  });

  it("shows a failed theme export through the row's error state", async () => {
    const t = resolveStrings("en");
    vi.mocked(exportDoc.exportSaveDialog).mockRejectedValueOnce(
      new Error("dialog failed"),
    );
    render(<ThemeSection t={t} />);
    fireEvent.click(screen.getByRole("button", { name: t.themeExportButton }));
    expect(await screen.findByRole("alert")).toHaveTextContent("dialog failed");
    expect(exportDoc.exportSaveDialog).toHaveBeenCalledOnce();
  });
});
