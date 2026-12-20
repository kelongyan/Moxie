// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveStrings } from "../../i18n/strings";
import { links } from "../../platform/ipc";
import { AboutSection } from "./about";

vi.mock("../../platform/app-info", () => ({
  appVersion: () => Promise.resolve("1.0.4"),
}));
vi.mock("../../platform/capabilities", () => ({ canAutoUpdate: true }));
vi.mock("../../platform/ipc", () => ({ links: { openAboutLink: vi.fn() } }));
vi.mock("./update-controls", () => ({
  UpdateButton: () => <button type="button">Check for Updates</button>,
}));

const t = resolveStrings("en");
afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

describe("About", () => {
  it("shows the app's version", async () => {
    render(<AboutSection t={t} />);
    expect(await screen.findByText("Version 1.0.4")).toBeInTheDocument();
    expect(screen.getByText("Moxie")).toBeInTheDocument();
    expect(screen.getByText(t.aboutMadeBy)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Check for Updates" }),
    ).toBeInTheDocument();
    expect(screen.getByText(t.aboutLinksLabel)).toBeInTheDocument();
  });

  it("opens GitHub and Gitee by name", () => {
    render(<AboutSection t={t} />);
    fireEvent.click(screen.getByRole("button", { name: "GitHub" }));
    fireEvent.click(screen.getByRole("button", { name: t.aboutGitee }));
    expect(vi.mocked(links.openAboutLink).mock.calls).toEqual([
      ["github"],
      ["gitee"],
    ]);
  });
});
