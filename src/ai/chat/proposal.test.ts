import { describe, expect, it } from "vitest";
import { parseProposal } from "./proposal";

describe("parseProposal", () => {
  it("writes the reply's LaTeX maths in dollars", () => {
    const proposal = parseProposal(
      JSON.stringify({ action: "append", text: "so \\(x\\) and\n\\[y^2\\]" }),
    );
    expect(proposal?.text).toBe("so $x$ and\n$$\ny^2\n$$");
  });
});
