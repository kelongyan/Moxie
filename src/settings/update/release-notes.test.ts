import { describe, expect, it } from "vitest";
import { parseReleaseNotes } from "./release-notes";

describe("release notes", () => {
  it("parses headings, lists, inline markup and dividers", () => {
    expect(
      parseReleaseNotes(
        "### Improved\n\n- Faster **startup**\n- Fixed `code`\n\n---\n\nThanks.",
      ),
    ).toEqual([
      {
        kind: "heading",
        level: 3,
        inlines: [{ type: "text", value: "Improved" }],
      },
      {
        kind: "list",
        items: [
          [
            { type: "text", value: "Faster " },
            { type: "strong", value: "startup" },
          ],
          [
            { type: "text", value: "Fixed " },
            { type: "code", value: "code" },
          ],
        ],
      },
      { kind: "divider" },
      {
        kind: "paragraph",
        inlines: [{ type: "text", value: "Thanks." }],
      },
    ]);
  });

  it("only turns http(s) links into links and keeps raw markup as text", () => {
    const blocks = parseReleaseNotes(
      "[docs](https://example.com) [bad](javascript:alert(1)) <b>raw</b>",
    );

    expect(blocks).toEqual([
      {
        kind: "paragraph",
        inlines: [
          {
            type: "link",
            value: "docs",
            href: "https://example.com",
          },
          {
            type: "text",
            value: " [bad](javascript:alert(1)) <b>raw</b>",
          },
        ],
      },
    ]);
  });
});
