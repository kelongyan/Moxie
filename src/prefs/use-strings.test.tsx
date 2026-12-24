// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { SettingsProvider, useSettings, useStrings } from "./SettingsContext";
import { installTestLocalStorage } from "../dev/test-local-storage";

beforeAll(installTestLocalStorage);
afterEach(cleanup);

describe("useStrings", () => {
  it("does not re-render string-only consumers when non-language settings change", () => {
    let renders = 0;
    let set!: ReturnType<typeof useSettings>["setSettings"];
    function Label() {
      const t = useStrings();
      renders++;
      return <span data-testid="label">{t.settingsTitle}</span>;
    }
    function Setter() {
      const s = useSettings();
      set = s.setSettings;
      return null;
    }
    render(
      <SettingsProvider>
        <Setter />
        <Label />
      </SettingsProvider>,
    );
    const before = renders;
    act(() => set({ customCss: "p { color: red }", docTextSize: 20 }));
    expect(screen.getByTestId("label").textContent).toBeTruthy();
    expect(renders).toBe(before);
  });

  it("returns previous settings object on a no-op setSettings patch", () => {
    let settingsRef: object | null = null;
    let set!: ReturnType<typeof useSettings>["setSettings"];
    function Probe() {
      const s = useSettings();
      settingsRef = s.settings;
      set = s.setSettings;
      return null;
    }
    render(
      <SettingsProvider>
        <Probe />
      </SettingsProvider>,
    );
    const before = settingsRef;
    act(() => set({ theme: (settingsRef as { theme: never }).theme }));
    expect(settingsRef).toBe(before);
  });
});
