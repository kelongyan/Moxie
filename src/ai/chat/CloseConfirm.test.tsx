// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CloseConfirmBar } from "./CloseConfirm";

vi.mock("../../ui/announce", () => ({ announce: vi.fn() }));

const labels = {
  closeConfirm: "{n} edits are still undecided.",
  closeConfirmAccept: "Accept all",
  closeConfirmReject: "Reject all",
  closeConfirmCancel: "Cancel",
};

describe("the close confirmation bar", () => {
  it("takes focus and announces how many edits are waiting", async () => {
    const { announce } = await import("../../ui/announce");
    render(
      <CloseConfirmBar
        labels={labels}
        pendingCount={2}
        onAcceptAll={() => {}}
        onRejectAll={() => {}}
        onClose={() => {}}
        onCancel={() => {}}
      />,
    );
    const bar = screen.getByRole("group", {
      name: "2 edits are still undecided.",
    });
    expect(document.activeElement).toBe(bar);
    expect(announce).toHaveBeenCalledWith("2 edits are still undecided.");
  });
});
