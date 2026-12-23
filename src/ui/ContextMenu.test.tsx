// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContextMenu } from "./ContextMenu";

afterEach(cleanup);

describe("ContextMenu submenu keyboard navigation", () => {
  it("keeps Home and End inside the open submenu", async () => {
    render(
      <ContextMenu
        x={0}
        y={0}
        onClose={vi.fn()}
        items={[
          {
            label: "More",
            items: [
              { label: "First", onSelect: vi.fn() },
              { label: "Last", onSelect: vi.fn() },
            ],
          },
        ]}
      />,
    );
    fireEvent.click(document.querySelector(".context-menu-group")!);
    const submenu = document.querySelector<HTMLElement>(".context-submenu")!;
    const rows = within(submenu).getAllByRole("menuitem");
    await waitFor(() => expect(document.activeElement).toBe(rows[0]));

    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(document.activeElement).toBe(rows[0]);
  });
});
