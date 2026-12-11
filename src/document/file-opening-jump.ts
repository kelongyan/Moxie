import { lastCaret } from "./last-carets";
import type { TabJump } from "../editor/tab-jump";

export function openingJump(
  open: {
    anchor?: string;
    restoreCaret?: boolean;
  },
  path: string,
  diskMtime: number | null,
  restoreCarets: boolean,
): TabJump | null {
  if (open.anchor) return { kind: "heading", anchor: open.anchor };
  const at =
    open.restoreCaret && restoreCarets ? lastCaret(path, diskMtime) : null;
  return at && { kind: "caret", at };
}
