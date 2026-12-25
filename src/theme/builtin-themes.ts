import type { TextKey } from "../i18n/strings";

/// Built-in content themes. "default" is Moxie's own look (no attribute);
/// other looks are imported themes. A setting naming a withdrawn built-in
/// (Paper, Slate, Forest, Folio, Parchment) falls back to default.
export type BuiltinContentThemeId = "default" | "primer";

/// `nameKey` gives the picker label in the app language; `name` is the
/// English fallback. A built-in with only a palette also gets a dark form,
/// so switching appearance never half-applies.
export const BUILTIN_CONTENT_THEMES: {
  id: BuiltinContentThemeId;
  name: string;
  nameKey: TextKey;
}[] = [
  { id: "default", name: "Default", nameKey: "themeNameDefault" },
  { id: "primer", name: "Primer", nameKey: "themeNamePrimer" },
];
