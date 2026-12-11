import { currentStrings } from "../i18n/current";
import type { Settings } from "../prefs/SettingsContext";
import { BUILTIN_CONTENT_THEMES } from "../theme/builtin-themes";
import { emitToWindow } from "../platform/events";
import { thisWindow } from "../platform/this-window";
import { runCommand } from "./commands";
import { runMenuAction } from "./menu/app-menu-actions";
import { paletteNow, type PaletteEntry } from "./command-palette";

/**
 * The `moxie` commands a window answers: the command palette, themes and
 * export. Rust's listener (src-tauri/src/cli/app.rs) hands them over.
 */

/** Shape shared with CliRequestEvent in src-tauri/src/cli/app.rs. */
export interface CliRequest {
  id: string;
  command: string;
  args: string[];
  cwd: string;
  json: boolean;
}

export interface CliAnswer {
  out: string;
  err: string;
  exit: number;
}

/** What the window gives the commands, read when they run. */
export interface CliWindow {
  openPath: (path: string) => Promise<void>;
  activePath: string | null;
  settings: Settings;
  setSettings: (patch: Partial<Settings>) => void;
}

type Handler = (
  request: CliRequest,
  window: () => CliWindow,
) => Promise<CliAnswer>;

const ok = (out: string): CliAnswer => ({ out, err: "", exit: 0 });
const fail = (err: string, exit = 1): CliAnswer => ({ out: "", err, exit });

/** Rows as aligned columns, or as JSON objects with `--json`. */
export function rows(
  request: Pick<CliRequest, "json">,
  list: Record<string, string>[],
): CliAnswer {
  if (request.json) return ok(JSON.stringify(list));
  const keys = Object.keys(list[0] ?? {});
  const widths = keys.map((k) => Math.max(...list.map((r) => r[k].length)));
  return ok(
    list
      .map((r) =>
        keys
          .map((k, i) => (i < keys.length - 1 ? r[k].padEnd(widths[i]) : r[k]))
          .join("  ")
          .trimEnd(),
      )
      .join("\n"),
  );
}

/** A palette entry's id: its command's, or its menu item's. */
export function entryId({ run }: PaletteEntry): string {
  if ("command" in run) return run.command;
  if ("local" in run.menu) return run.menu.local;
  return run.menu.native;
}

const commands: Handler = async (request) => {
  const [verb = "list", id, ...rest] = request.args;
  const entries = paletteNow();
  if (verb === "list" && id === undefined)
    return rows(
      request,
      entries.map((e) => ({
        id: entryId(e),
        label: e.where ? `${e.label} (${e.where})` : e.label,
      })),
    );
  if (verb !== "run" || !id || rest.length > 0)
    return fail("Usage: moxie commands [list | run <id>]", 2);
  const entry = entries.find((e) => entryId(e) === id);
  if (!entry) return fail(`No command '${id}' can run now.`);
  if ("command" in entry.run) runCommand(entry.run.command);
  else runMenuAction(entry.run.menu);
  return ok("");
};

const theme: Handler = async (request, window) => {
  const [verb = "list", wanted, ...rest] = request.args;
  const t = currentStrings();
  const { themeId, userThemes } = window().settings;
  const themes = [
    ...BUILTIN_CONTENT_THEMES.map((b) => ({ id: b.id, name: t[b.nameKey] })),
    ...userThemes.map((u) => ({ id: u.id, name: u.name })),
  ];
  if (verb === "list" && wanted === undefined)
    return rows(
      request,
      themes.map((th) => ({
        current: th.id === themeId ? "*" : "",
        id: th.id,
        name: th.name,
      })),
    );
  if (verb !== "set" || !wanted || rest.length > 0)
    return fail("Usage: moxie theme list | set <id>", 2);
  const lower = wanted.toLowerCase();
  const found = themes.find(
    (th) => th.id === wanted || th.name.toLowerCase() === lower,
  );
  if (!found) return fail(`No theme '${wanted}'. See 'moxie theme list'.`);
  window().setSettings({ themeId: found.id });
  return ok("");
};

/** How long the document has to open in the editor before it exports. */
const EDITOR_WITHIN_MS = 15_000;

const exportDocument: Handler = async (request, window) => {
  const [path, format] = request.args;
  await window().openPath(path);
  const deadline = Date.now() + EDITOR_WITHIN_MS;
  while (
    window().activePath !== path ||
    !document.querySelector('[data-active-tab="true"] .milkdown')
  ) {
    if (Date.now() > deadline)
      return fail(`${path} didn't open in Moxie's editor.`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const [event, payload] =
    format === "pdf" || format === "html"
      ? [`menu-export-${format}`, undefined]
      : ["menu-export-pandoc", format];
  const { label } = thisWindow();
  await emitToWindow({ kind: "WebviewWindow", label }, event, payload);
  return ok("");
};

const HANDLERS: Record<string, Handler> = {
  commands,
  theme,
  export: exportDocument,
};

export async function answerCliRequest(
  request: CliRequest,
  window: () => CliWindow,
): Promise<CliAnswer> {
  const handler = HANDLERS[request.command];
  if (!handler) return fail(`'${request.command}' is not a moxie command.`, 2);
  try {
    return await handler(request, window);
  } catch (err) {
    return fail(String((err as Error)?.message ?? err));
  }
}
