import { useEffect, useState } from "react";
import { LOCAL_KEYS, readLocalJson, writeLocal } from "../../storage/local";

/** What the writer wants before a piece is drafted: who reads it, how long
 *  and in what voice, in what shape - and whether to approve an outline
 *  first. Sent with each Write message until cleared. */
export interface WritingBrief {
  audience: string;
  length: string;
  tone: string;
  format: string;
  outlineFirst: boolean;
}

export const EMPTY_BRIEF: WritingBrief = {
  audience: "",
  length: "",
  tone: "",
  format: "",
  outlineFirst: false,
};

export function briefIsSet(brief: WritingBrief): boolean {
  return (
    brief.outlineFirst ||
    [brief.audience, brief.length, brief.tone, brief.format].some(
      (value) => value.trim() !== "",
    )
  );
}

/** The brief as the block the model reads before the user's message; empty
 *  when nothing is set. */
export function briefBlock(brief: WritingBrief): string {
  if (!briefIsSet(brief)) return "";
  const lines = [
    brief.audience.trim() && `Audience: ${brief.audience.trim()}`,
    brief.length.trim() && `Length: ${brief.length.trim()}`,
    brief.tone.trim() && `Tone: ${brief.tone.trim()}`,
    brief.format.trim() && `Format: ${brief.format.trim()}`,
    brief.outlineFirst &&
      "Approach: first propose only a short outline and stop; write the full text only after the user approves it.",
  ].filter(Boolean);
  return `<writing-brief>\n${lines.join("\n")}\n</writing-brief>`;
}

export function withBrief(message: string, brief: WritingBrief): string {
  const block = briefBlock(brief);
  return block ? `${block}\n\n${message}` : message;
}

function readBrief(): WritingBrief {
  const raw = readLocalJson(LOCAL_KEYS.writingBrief);
  if (typeof raw !== "object" || raw === null) return EMPTY_BRIEF;
  const value = raw as Partial<Record<keyof WritingBrief, unknown>>;
  const text = (key: keyof WritingBrief) =>
    typeof value[key] === "string" ? (value[key] as string) : "";
  return {
    audience: text("audience"),
    length: text("length"),
    tone: text("tone"),
    format: text("format"),
    outlineFirst: value.outlineFirst === true,
  };
}

/** The writing brief, kept in local storage until cleared. */
export function useWritingBrief() {
  const [brief, setBrief] = useState<WritingBrief>(readBrief);
  useEffect(() => {
    writeLocal(LOCAL_KEYS.writingBrief, JSON.stringify(brief));
  }, [brief]);
  return [brief, setBrief] as const;
}

/** The brief together with whether its panel is open, so a composer has one
 *  concern to call rather than two separate hooks. */
export function useComposerBrief() {
  const [brief, setBrief] = useWritingBrief();
  const [open, setOpen] = useState(false);
  return { brief, setBrief, open, setOpen };
}
