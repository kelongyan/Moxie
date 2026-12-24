/**
 * Dev-only stub of the Tauri IPC globals, so the editor runs in a plain
 * browser. Commands resolve to null; `window.__devEmitTauriEvent(name,
 * payload)` fires tracked listeners.
 */
import type {
  DirEntryInfo_Serialize,
  FolderIndex,
} from "../platform/bindings/files";
import type {
  ChatAttachment,
  StreamEvent_Serialize,
} from "../platform/bindings/ai-agent";
import type { CustomEndpointStatus_Serialize } from "../platform/bindings/auth";
import {
  CUSTOM_ENDPOINT_CHANGED,
  type CustomEndpointModel,
} from "../platform/ipc-auth";
import type { SentBlock } from "../ai/doc-blocks";
import { namedCall, settledArguments, settledTurns } from "./settle-calls";
import { pathIndex, resolveTarget } from "../links/link-resolve";
import { emitMenuEvent } from "../platform/menu-events";
import type { NativeMenuId } from "../app/menu/app-menu-model";

export function installDevTauriShim(): void {
  if (!import.meta.env.DEV) return;
  const w = window as unknown as Record<string, unknown>;
  if ("__TAURI_INTERNALS__" in w) return; // real Tauri runtime present

  w.isTauri = true;
  let nextCallbackId = 1;
  // event name -> handler callback ids (as registered via transformCallback)
  const listeners = new Map<string, number[]>();

  // The settings/UI-state/history store, in memory. Only reached when a test
  // installs `window.__BOOT__`; `window.__devStorage` exposes it, `log` included.
  // `__devLiveSettings` overrides the boot settings; `__devStorageLatency` (ms)
  // delays every storage write's answer.
  const boot = w.__BOOT__ as
    | {
        settings?: Record<string, unknown>;
        rev?: number;
        uiState?: Record<string, unknown>;
      }
    | undefined;
  const live = w.__devLiveSettings as Record<string, unknown> | undefined;
  const store = {
    settings: { ...(live ?? boot?.settings ?? {}) } as Record<string, unknown>,
    rev: (boot?.rev ?? 1) + (live ? 10 : 0),
    patches: [] as Record<string, unknown>[],
    fills: [] as Record<string, unknown>[],
    log: [] as string[],
    uiState: { ...(boot?.uiState ?? {}) } as Record<string, unknown>,
    histories: { chat: [], clipboard: [] } as Record<string, unknown[]>,
    // Conversation files by id, and how many sit in the trash.
    conversations: {} as Record<string, unknown>,
    archivedChats: 0,
    // The key is kept but, as in Rust, never handed back.
    customEndpoint: null as {
      baseUrl: string;
      apiKey: string | null;
      models: CustomEndpointModel[];
    } | null,
    revisionChoices: null as unknown,
    keptProposals: {} as Record<string, unknown>,
    keptPictures: {} as Record<string, unknown>,
  };
  w.__devStorage = store;
  // Bounded: a long smoke-testing session in the browser invokes a lot.
  const log = (entry: string) => {
    if (store.log.push(entry) > 2000) store.log.splice(0, 1000);
  };
  const answer = <T>(cmd: string, value: T): Promise<T> => {
    const latency = Number(w.__devStorageLatency) || 0;
    return new Promise((resolve) =>
      setTimeout(() => {
        log(`${cmd}:done`);
        resolve(value);
      }, latency),
    );
  };
  const sameEndpoint = (a: string, b: string) =>
    a.trim().replace(/\/+$/, "") === b.trim().replace(/\/+$/, "");
  const emitSoon = (event: string, payload: unknown) =>
    queueMicrotask(() =>
      (w.__devEmitTauriEvent as (e: string, p?: unknown) => void)(
        event,
        payload,
      ),
    );
  const historyKey = (kind: unknown, entry: unknown) =>
    (entry as Record<string, unknown>)?.[kind === "chat" ? "id" : "text"];
  // A conversation is kept whole and listed as its summary.
  const keepConversation = (entry: Record<string, unknown>) => {
    store.conversations[String(entry.id)] = entry;
    const { turns, ...summary } = entry;
    return { ...summary, turnCount: Array.isArray(turns) ? turns.length : 0 };
  };
  // `window.__devChatHistory` starts the chat history, `archived` in its trash.
  const startChats = w.__devChatHistory as
    { saved: Record<string, unknown>[]; archived?: number } | undefined;
  if (startChats) {
    store.histories.chat = startChats.saved.map(keepConversation);
    store.archivedChats = startChats.archived ?? 0;
  }
  function storageCommand(
    cmd: string,
    args: Record<string, unknown> = {},
  ): Promise<unknown> | null {
    const kind = args.kind as string;
    switch (cmd) {
      case "settings_get":
        return Promise.resolve({ value: store.settings, rev: store.rev });
      case "settings_patch": {
        const patch = args.patch as Record<string, unknown>;
        store.settings = { ...store.settings, ...patch };
        store.patches.push(patch);
        store.rev += 1;
        emitSoon("settings-changed", { rev: store.rev, patch, from: "main" });
        return answer(cmd, store.rev);
      }
      case "settings_fill_defaults": {
        // Only the fields not set yet.
        const defaults = args.defaults as Record<string, unknown>;
        const added = Object.fromEntries(
          Object.entries(defaults).filter(([key]) => !(key in store.settings)),
        );
        store.fills.push(added);
        if (Object.keys(added).length > 0) {
          store.settings = { ...store.settings, ...added };
          store.rev += 1;
        }
        return answer(cmd, { value: store.settings, rev: store.rev });
      }
      case "ui_state_get":
        return Promise.resolve(store.uiState);
      case "ui_state_patch":
        store.uiState = {
          ...store.uiState,
          ...(args.patch as Record<string, unknown>),
        };
        return answer(cmd, null);
      case "history_list":
        return Promise.resolve(store.histories[kind] ?? []);
      case "history_upsert": {
        const entry = (
          typeof args.entry === "string" ? JSON.parse(args.entry) : args.entry
        ) as Record<string, unknown>;
        const key = historyKey(kind, entry);
        const listed = kind === "chat" ? keepConversation(entry) : entry;
        store.histories[kind] = [
          listed,
          ...store.histories[kind].filter((e) => historyKey(kind, e) !== key),
        ];
        return answer(cmd, null);
      }
      case "history_remove":
        store.histories[kind] = store.histories[kind].filter(
          (e) => historyKey(kind, e) !== args.key,
        );
        if (kind === "chat") delete store.conversations[String(args.key)];
        return answer(cmd, null);
      case "history_clear":
        store.histories[kind] = [];
        if (kind === "chat") store.conversations = {};
        return answer(cmd, null);
      case "chat_history_get":
        return Promise.resolve(store.conversations[String(args.id)] ?? null);
      // Every word in one message or reply, newest conversation first.
      case "chat_history_search": {
        const terms = String(args.query)
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean);
        const hits = (
          store.histories.chat as Record<string, unknown>[]
        ).flatMap((summary) => {
          const entry = store.conversations[String(summary.id)] as
            { turns?: { kind: string; text?: string }[] } | undefined;
          const turn = entry?.turns?.find(
            (t) =>
              (t.kind === "User" || t.kind === "Assistant") &&
              terms.every((w) => (t.text ?? "").toLowerCase().includes(w)),
          );
          return turn
            ? [
                {
                  ...summary,
                  role: turn.kind === "User" ? "user" : "assistant",
                  snippet: turn.text,
                },
              ]
            : [];
        });
        return Promise.resolve(terms.length ? hits : []);
      }
      // A writer's own notes by "<part>:<path>", in `window.__devOwnNotes`.
      case "own_notes_read":
        return Promise.resolve(
          ((w.__devOwnNotes ??= {}) as Record<string, string>)[
            `${String(args.part)}:${String(args.path)}`
          ] ?? null,
        );
      case "own_notes_write": {
        const kept = (w.__devOwnNotes ??= {}) as Record<string, string>;
        const key = `${String(args.part)}:${String(args.path)}`;
        if (["[]", "{}"].includes(String(args.value))) delete kept[key];
        else kept[key] = String(args.value);
        return Promise.resolve(null);
      }
      case "undo_file_save": {
        const kept = (w.__devUndoFiles ??= {}) as Record<string, string[]>;
        kept[String(args.path)] = [String(args.hash), String(args.history)];
        return Promise.resolve(null);
      }
      case "undo_file_load": {
        const kept = (w.__devUndoFiles ??= {}) as Record<string, string[]>;
        const [hash, history] = kept[String(args.path)] ?? [];
        return Promise.resolve(hash === args.hash ? history : null);
      }
      case "undo_file_move": {
        const kept = (w.__devUndoFiles ??= {}) as Record<string, string[]>;
        const from = String(args.from);
        if (kept[from]) kept[String(args.to)] = kept[from];
        delete kept[from];
        return Promise.resolve(null);
      }
      case "chat_history_archived":
        return Promise.resolve(store.archivedChats);
      case "cli_command_status":
        return answer(cmd, "missing");
      case "ai_records_export":
        return answer(cmd, {
          conversations: Object.values(store.conversations),
          memories: [],
        });
      case "ai_records_import":
        return answer(cmd, { conversations: 0, memories: 0 });
      case "chat_history_move_document": {
        for (const entry of [
          ...store.histories.chat,
          ...Object.values(store.conversations),
        ] as Record<string, unknown>[])
          if (entry.docPath === args.from) entry.docPath = args.to;
        emitSoon("history-changed", {
          kind: "chat",
          op: { type: "reload" },
          from: "",
        });
        return answer(cmd, null);
      }
      // An empty key keeps the stored one, for the URL it was saved with only.
      case "custom_endpoint_status": {
        const saved = store.customEndpoint;
        return Promise.resolve(
          (saved && {
            base_url: saved.baseUrl,
            api_key: null,
            has_api_key: !!saved.apiKey,
            models: saved.models,
          }) satisfies CustomEndpointStatus_Serialize | null,
        );
      }
      case "set_custom_endpoint": {
        const baseUrl = String(args.baseUrl ?? "");
        const typed = typeof args.apiKey === "string" ? args.apiKey.trim() : "";
        const saved = store.customEndpoint;
        store.customEndpoint = {
          baseUrl,
          apiKey:
            typed ||
            (saved && sameEndpoint(saved.baseUrl, baseUrl)
              ? saved.apiKey
              : null),
          models: args.models as CustomEndpointModel[],
        };
        emitSoon(CUSTOM_ENDPOINT_CHANGED, null);
        return storageCommand("custom_endpoint_status");
      }
      case "fetch_custom_models":
        return Promise.resolve([]);
      case "clear_custom_endpoint":
        store.customEndpoint = null;
        emitSoon(CUSTOM_ENDPOINT_CHANGED, null);
        return Promise.resolve(null);
      case "revision_choices_read":
        return Promise.resolve(store.revisionChoices);
      case "revision_choices_write":
        store.revisionChoices = args.log ?? null;
        return answer(cmd, null);
      // A document's undecided proposals, by path.
      case "kept_proposals_read":
        return Promise.resolve(
          store.keptProposals[String(args.docPath)] ?? null,
        );
      case "kept_proposals_write":
        if (args.kept == null) delete store.keptProposals[String(args.docPath)];
        else store.keptProposals[String(args.docPath)] = args.kept;
        // Pictures kept beside them: `window.__devKeptPictures`.
        store.keptPictures[String(args.docPath)] = args.pictures ?? [];
        (window as { __devKeptPictures?: unknown }).__devKeptPictures =
          store.keptPictures;
        return answer(cmd, null);
    }
    return null;
  }

  // Saved theme stylesheets, in memory. `window.__devThemeFiles` is what
  // was saved.
  const themeFiles = new Map<string, string>();
  w.__devThemeFiles = themeFiles;
  function themeCommand(
    cmd: string,
    args: Record<string, unknown> = {},
  ): Promise<unknown> | null {
    switch (cmd) {
      case "save_theme_css":
        themeFiles.set(`${args.id}/${args.variant}`, String(args.css));
        return Promise.resolve(null);
      case "load_theme_css":
        return Promise.resolve(
          themeFiles.get(`${args.id}/${args.variant}`) ?? null,
        );
      case "delete_theme":
        for (const key of [...themeFiles.keys()])
          if (key.startsWith(`${args.id}/`)) themeFiles.delete(key);
        return Promise.resolve(null);
    }
    return null;
  }

  // A folder of documents in memory: `window.__devFs = { "/notes/a.md": "# A" }`
  // (files only). `__devPickFolder` answers the folder picker ("TOO_BROAD"
  // refuses); `__devRecents` are the recent lists.
  const recents = { files: [] as string[], folders: [] as string[] };
  w.__devRecents = recents;
  const pushRecent = (list: string[], path: string) => {
    const at = list.indexOf(path);
    if (at >= 0) list.splice(at, 1);
    list.unshift(path);
  };
  function fsCommand(
    cmd: string,
    args: Record<string, unknown> = {},
  ): Promise<unknown> | null {
    const files = w.__devFs as Record<string, string> | undefined;
    switch (cmd) {
      case "pick_open_folder": {
        const picked = w.__devPickFolder ?? null;
        return picked === "TOO_BROAD"
          ? Promise.reject("TOO_BROAD")
          : Promise.resolve(picked);
      }
      case "add_recent_file":
        pushRecent(recents.files, String(args.path));
        return Promise.resolve(null);
      case "add_recent_folder":
        pushRecent(recents.folders, String(args.path));
        return Promise.resolve(null);
      case "list_recent_files":
        return Promise.resolve([...recents.files]);
      case "list_recent_folders":
        return Promise.resolve([...recents.folders]);
      // Files opened from outside before the window was ready: none here. The
      // native side always answers with a list.
      case "take_pending_open_paths":
        return Promise.resolve([]);
    }
    // No fake folder: the folder of a document opened anyway (dropped in,
    // `__devFiles`) lists as empty, as the native side never answers null.
    if (!files) return cmd === "list_dir" ? Promise.resolve([]) : null;
    const path = String(args.path ?? args.root ?? "");
    switch (cmd) {
      case "read_text_file":
        return path in files ? Promise.resolve(files[path]) : null;
      // A save into the folder lands in it, so a test reads it back there.
      case "write_text_file":
        files[path] = String(args.contents);
        return Promise.resolve(null);
      case "file_mtime_ms":
        return Promise.resolve(path in files ? 1 : null);
      case "list_dir": {
        const entries = new Map<string, boolean>();
        for (const file of Object.keys(files)) {
          if (!file.startsWith(`${path}/`)) continue;
          const [name, ...rest] = file.slice(path.length + 1).split("/");
          entries.set(name, rest.length > 0);
        }
        return Promise.resolve(
          [...entries]
            .map(([name, isDir]) => ({
              name,
              path: `${path}/${name}`,
              is_dir: isDir,
              hidden: name.startsWith("."),
              // `__devIgnored`: paths a .gitignore would leave out.
              ignored: (
                (w.__devIgnored as string[] | undefined) ?? []
              ).includes(`${path}/${name}`),
              modified_ms:
                (w.__devMtimes as Record<string, number> | undefined)?.[
                  `${path}/${name}`
                ] ?? null,
            }))
            .sort((a, b) =>
              a.is_dir !== b.is_dir
                ? a.is_dir
                  ? -1
                  : 1
                : a.name.localeCompare(b.name),
            ) satisfies DirEntryInfo_Serialize[],
        );
      }
      // A folder is the files under it; an empty one holds a hidden ".keep".
      case "tree_create_document":
      case "tree_create_folder": {
        const name = String(args.name).trim();
        if (!name || name.includes("/")) return Promise.reject("Invalid name");
        const doc = cmd === "tree_create_document";
        const target = `${String(args.dir)}/${doc && !/\.(md|markdown)$/i.test(name) ? `${name}.md` : name}`;
        if (
          Object.keys(files).some(
            (f) => f === target || f.startsWith(`${target}/`),
          )
        )
          return Promise.reject("Already exists");
        files[doc ? target : `${target}/.keep`] = "";
        return Promise.resolve(target);
      }
      case "open_path_in_new_window": {
        // No second window in the browser: what would open is recorded.
        (
          ((window as unknown as Record<string, unknown>).__devNewWindows ??=
            []) as string[]
        ).push(path);
        return Promise.resolve(null);
      }
      case "tree_move_entry": {
        const into = String(args.into);
        const target = `${into}/${path.split("/").pop()}`;
        if (into === path.slice(0, path.lastIndexOf("/")))
          return Promise.reject("Already there");
        if (into === path || into.startsWith(`${path}/`))
          return Promise.reject("A folder can't move into itself");
        if (
          Object.keys(files).some(
            (f) => f === target || f.startsWith(`${target}/`),
          )
        )
          return Promise.reject("Already exists");
        for (const file of Object.keys(files)) {
          if (file !== path && !file.startsWith(`${path}/`)) continue;
          files[target + file.slice(path.length)] = files[file];
          delete files[file];
        }
        return Promise.resolve(target);
      }
      case "tree_rename_entry": {
        const name = String(args.name).trim();
        if (!name || name.includes("/")) return Promise.reject("Invalid name");
        const isDoc =
          /\.(md|markdown)$/i.test(path) && !(`${path}/.keep` in files);
        const leaf = isDoc && !name.includes(".") ? `${name}.md` : name;
        const target = `${path.slice(0, path.lastIndexOf("/"))}/${leaf}`;
        if (target === path) return Promise.resolve(path);
        if (
          Object.keys(files).some(
            (f) => f === target || f.startsWith(`${target}/`),
          )
        )
          return Promise.reject("Already exists");
        for (const file of Object.keys(files)) {
          if (file !== path && !file.startsWith(`${path}/`)) continue;
          files[target + file.slice(path.length)] = files[file];
          delete files[file];
        }
        return Promise.resolve(target);
      }
      case "tree_trash_entry": {
        if (path === String(args.root)) return Promise.reject("Tree root");
        const trashed = ((
          window as unknown as Record<string, unknown>
        ).__devTrashed ??= []) as string[];
        for (const file of Object.keys(files)) {
          if (file !== path && !file.startsWith(`${path}/`)) continue;
          delete files[file];
        }
        trashed.push(path);
        return Promise.resolve(null);
      }
      case "folder_documents": {
        const documents = Object.keys(files)
          .filter(
            (file) =>
              file.startsWith(`${path}/`) &&
              !file.slice(path.length).includes("/.") &&
              /\.(md|markdown)$/i.test(file),
          )
          .sort()
          .map((file) => ({
            path: file,
            rel: file.slice(path.length + 1),
            text: files[file],
          }));
        return Promise.resolve({ documents, truncated: false });
      }
      case "link_update_candidates": {
        const fromPath = String(args.from)
          .replace(/\\/g, "/")
          .replace(/\/+$/, "");
        const toPath = String(args.to).replace(/\\/g, "/").replace(/\/+$/, "");
        const needles = (args.needles as string[]).map((n) => n.toLowerCase());
        const documents = Object.keys(files)
          .filter((file) => {
            if (
              !file.startsWith(`${path}/`) ||
              file.slice(path.length).includes("/.") ||
              !/\.(md|markdown)$/i.test(file)
            )
              return false;
            if (
              file === fromPath ||
              file.startsWith(`${fromPath}/`) ||
              file === toPath ||
              file.startsWith(`${toPath}/`)
            )
              return true;
            const text = files[file];
            for (
              let at = text.indexOf("[");
              at >= 0;
              at = text.indexOf("[", at + 1)
            ) {
              const slice = text.slice(at + 1, at + 193);
              const cut = slice.search(/[)\]\n]/);
              const seg = (cut < 0 ? slice : slice.slice(0, cut)).toLowerCase();
              if (needles.some((n) => n && seg.includes(n))) return true;
            }
            return false;
          })
          .sort()
          .map((file) => ({
            path: file,
            rel: file.slice(path.length + 1),
            text: files[file],
          }));
        return Promise.resolve({ documents, truncated: false });
      }
      case "folder_conventions": {
        const none = {
          sources: [],
          linkStyle: null,
          linkPath: null,
          linkRoot: null,
          updateLinks: null,
          attachments: null,
          softBreaks: null,
          templates: null,
          daily: null,
          weekly: null,
          monthly: null,
          templateFormats: null,
          newNotes: null,
          ignore: [],
          detected: null,
        };
        // The project's own .moxie/settings.json applies; an Obsidian vault
        // (a folder with a file under `.obsidian/`) is the one other app the
        // browser flows stand in for, offered until the project answers.
        let ours: Record<string, unknown> | null = null;
        let oursRoot = "";
        for (let dir = path; dir.includes("/") && !ours;) {
          try {
            const file = JSON.parse(
              files[`${dir}/.moxie/settings.json`] ?? "{}",
            ) as { conventions?: Record<string, unknown> };
            if (file.conventions) {
              ours = file.conventions;
              oursRoot = dir;
            }
          } catch {
            /* not ours */
          }
          dir = dir.slice(0, dir.lastIndexOf("/"));
        }
        const mine = <T>(key: string) =>
          ours && ours[key] !== undefined
            ? { value: ours[key] as T, app: "moxie", root: oursRoot }
            : null;
        const applied = {
          ...none,
          linkStyle: mine<string>("linkStyle"),
          linkPath: mine<string>("linkPath"),
          attachments: mine<string>("attachments"),
          softBreaks: mine<boolean>("softBreaks"),
          updateLinks: mine<string>("updateLinks"),
        };
        for (let dir = path; dir.includes("/");) {
          if (
            Object.keys(files).some((f) => f.startsWith(`${dir}/.obsidian/`))
          ) {
            let app: Record<string, unknown> = {};
            try {
              app = JSON.parse(files[`${dir}/.obsidian/app.json`] ?? "{}");
            } catch {
              /* Obsidian's defaults */
            }
            const at = <T>(value: T) => ({ value, app: "obsidian", root: dir });
            let templates: Record<string, unknown> | null = null;
            try {
              templates = JSON.parse(
                files[`${dir}/.obsidian/templates.json`] ?? "null",
              );
            } catch {
              /* none */
            }
            return Promise.resolve({
              ...applied,
              sources: [{ app: "obsidian", root: dir }],
              detected: ours?.detected
                ? null
                : {
                    ...none,
                    linkStyle: at(
                      app.useMarkdownLinks === true ? "markdown" : "wiki",
                    ),
                    linkPath: at(String(app.newLinkFormat ?? "shortest")),
                    attachments: at(String(app.attachmentFolderPath ?? "/")),
                    softBreaks: at(app.strictLineBreaks !== true),
                    updateLinks: at(
                      app.alwaysUpdateLinks === false ? "ask" : "always",
                    ),
                    templateFormats: templates
                      ? at({
                          date: (templates.dateFormat as string) || null,
                          time: (templates.timeFormat as string) || null,
                        })
                      : null,
                  },
            });
          }
          dir = dir.slice(0, dir.lastIndexOf("/"));
        }
        return Promise.resolve(applied);
      }
      // The folder's notes, by the rules Rust's vault.rs shares with
      // link-resolve.ts.
      case "resolve_note_link": {
        const doc = String(args.docPath);
        const root = String(args.folder ?? doc.slice(0, doc.lastIndexOf("/")));
        const target = resolveTarget(
          pathIndex(
            root,
            Object.keys(files).filter((f) => f.startsWith(`${root}/`)),
          ),
          args.wiki ? `[[${String(args.link)}]]` : String(args.link),
          doc,
        );
        return Promise.resolve(
          target && { path: target.path, exists: target.exists },
        );
      }
      case "index_folder": {
        // The backend refuses these; the shim's "home" is /home/me.
        if (path === "/" || path === "/home/me")
          return Promise.reject("TOO_BROAD");
        const indexed = Object.keys(files)
          .filter(
            (file) =>
              file.startsWith(`${path}/`) &&
              !file.slice(path.length).includes("/."),
          )
          .sort()
          .map((file) => ({ path: file, rel: file.slice(path.length + 1) }));
        return Promise.resolve({
          files: indexed,
          truncated: false,
        } satisfies FolderIndex);
      }
    }
    return null;
  }

  w.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main", windowLabel: "main" },
    },
    // Tauri's Windows form of an asset URL, which a test can answer with
    // page.route - a custom scheme never reaches the network.
    convertFileSrc: (path: string, protocol = "asset") =>
      `http://${protocol}.localhost/${encodeURIComponent(path)}`,
    invoke: (
      cmd: string,
      args?: {
        event?: string;
        handler?: number;
        target?: { kind?: string };
        id?: NativeMenuId;
      },
    ) => {
      log(cmd);
      // Pages and links opened in the browser: `window.__devLinks`.
      if (cmd.startsWith("open_") && /_(page|link)$/.test(cmd))
        ((w.__devLinks ??= []) as unknown[]).push({ cmd, ...args });
      // `window.__devFiles = { path: text }` is a disk of documents;
      // `__devFileMtimes = { path: ms }` their times (default 1).
      const files = w.__devFiles as Record<string, string> | undefined;
      const filePath = String((args as { path?: unknown })?.path ?? "");
      // A PDF or a picture (`__devBinaryFiles`) isn't text, as on disk.
      if (
        cmd === "read_text_file" &&
        filePath in ((w.__devBinaryFiles ?? {}) as Record<string, string>)
      )
        return Promise.reject("stream did not contain valid UTF-8");
      // A save of one of them lands there, for a test to read back.
      if (files && filePath in files && cmd === "write_text_file") {
        files[filePath] = String((args as { contents?: unknown }).contents);
        return Promise.resolve(null);
      }
      if (files && filePath in files) {
        if (cmd === "read_text_file") return Promise.resolve(files[filePath]);
        if (cmd === "file_mtime_ms")
          return Promise.resolve(
            (w.__devFileMtimes as Record<string, number> | undefined)?.[
              filePath
            ] ?? 1,
          );
      }
      // `window.__devInvokeResults = { cmd: value }` answers a command with a
      // canned value.
      const canned = w.__devInvokeResults as
        Record<string, unknown> | undefined;
      if (canned && cmd in canned) {
        // And records it in `window.__devInvokeCalls`.
        ((w.__devInvokeCalls ??= []) as unknown[]).push({ cmd, ...args });
        let value = canned[cmd] as {
          __reject?: unknown;
          __hold?: boolean;
          value?: unknown;
        } | null;
        // Settled against the request's blocks, as the backend settles a model's.
        if (cmd === "ai_agent_message") {
          const blocks = ((args as { blocks?: SentBlock[] } | undefined)
            ?.blocks ?? []) as SentBlock[];
          value =
            value && typeof value === "object" && "__hold" in value
              ? { ...value, value: settledTurns(blocks, value.value) }
              : (settledTurns(blocks, value) as typeof value);
        }
        // `{ __events: [...], value }` first sends each event through the
        // command's Channel (a paper's progress), then answers.
        if (value && typeof value === "object" && "__events" in value) {
          const channel = (Object.values(args ?? {}) as unknown[]).find(
            (v) => !!v && typeof v === "object" && "onmessage" in v,
          ) as { onmessage?: (event: unknown) => void } | undefined;
          for (const event of (value as { __events: unknown[] }).__events)
            channel?.onmessage?.(event);
          return Promise.resolve((value as { value?: unknown }).value ?? null);
        }
        // `{ __hold: true, value }` answers (or fails, with `__reject`) only
        // once the test calls `window.__devRelease(cmd)`.
        if (value && typeof value === "object" && "__hold" in value) {
          const held = value;
          return new Promise((resolve, reject) => {
            const queue = (w.__devHeld ??= {}) as Record<
              string,
              (() => void)[]
            >;
            (queue[cmd] ??= []).push(() =>
              "__reject" in held ? reject(held.__reject) : resolve(held.value),
            );
            w.__devRelease ??= (name: string) => {
              for (const settle of queue[name]?.splice(0) ?? []) settle();
            };
          });
        }
        // `{ __reject: message }` fails the command instead, for error UI.
        return value && typeof value === "object" && "__reject" in value
          ? Promise.reject(value.__reject)
          : Promise.resolve(value);
      }
      // Online updates: release lists are empty by default, so a manual
      // check reports "latest"; e2e tests can seed __devUpdateReleases.
      if (cmd === "fetch_update_releases") {
        const releases = w.__devUpdateReleases as
          Record<string, unknown> | undefined;
        const source = String((args as { source?: unknown })?.source ?? "");
        return Promise.resolve(
          typeof releases?.[source] === "string"
            ? releases[source]
            : JSON.stringify(releases?.[source] ?? []),
        );
      }
      if (cmd === "fetch_update_text") {
        return Promise.resolve(
          typeof w.__devUpdateText === "string" ? w.__devUpdateText : "",
        );
      }
      if (
        cmd === "prepare_update_for_install" ||
        cmd === "ack_update_prepare" ||
        cmd === "cancel_update_download" ||
        cmd === "launch_installer_and_exit"
      )
        return Promise.resolve(null);
      if (cmd === "download_update_file") {
        const channel = (Object.values(args ?? {}) as unknown[]).find(
          (value) =>
            !!value &&
            typeof value === "object" &&
            "onmessage" in (value as object),
        ) as { onmessage?: (event: unknown) => void } | undefined;
        channel?.onmessage?.({ phase: "connecting" });
        channel?.onmessage?.({
          phase: "downloading",
          downloadedBytes: 1,
          totalBytes: 1,
          speedBps: 1,
        });
        channel?.onmessage?.({ phase: "verifying" });
        return Promise.resolve({
          status: "ready",
          installerPath: "C:\\Temp\\Moxie_e2e-setup.exe",
          verified: true,
        });
      }
      // The app-drawn menu crosses IPC too; without Rust its events stay here.
      if (cmd === "trigger_menu_item" && args?.id) {
        emitMenuEvent(args.id);
        return Promise.resolve(null);
      }
      if (
        cmd === "plugin:event|listen" &&
        args?.event &&
        typeof args.handler === "number"
      ) {
        // Tauri's own drag events go to the webview, which a label alone
        // (AnyLabel) doesn't hear in the app either.
        if (!(
          args.event.startsWith("tauri://drag") &&
          args.target?.kind === "AnyLabel"
        ))
          listeners.set(args.event, [
            ...(listeners.get(args.event) ?? []),
            args.handler,
          ]);
        // Without a real id every unlisten is a no-op and stale StrictMode handlers
        // double-fire.
        return Promise.resolve(args.handler);
      }
      // The phone menu sends its commands to this same window.
      if (cmd === "plugin:event|emit_to" && args?.event) {
        const { event, payload } = args as { event: string; payload?: unknown };
        queueMicrotask(() =>
          (w.__devEmitTauriEvent as (e: string, p?: unknown) => void)(
            event,
            payload,
          ),
        );
        return Promise.resolve(null);
      }
      const stored = storageCommand(cmd, args as Record<string, unknown>);
      if (stored) return stored;
      const theme = themeCommand(cmd, args as Record<string, unknown>);
      if (theme) return theme;
      const file = fsCommand(cmd, args as Record<string, unknown>);
      if (file) return file;
      // Null would make the manual completion trigger throw an error dialog.
      if (cmd === "ai_complete") {
        return Promise.resolve(
          " and this ghost text is a canned dev-shim suggestion.",
        );
      }
      // One canned issue, so the underline and hover popover can be tried.
      if (cmd === "ai_grammar_check") {
        const paragraph =
          (args as unknown as { paragraph?: string })?.paragraph ?? "";
        return Promise.resolve(
          paragraph.length > 0
            ? [
                {
                  start: 0,
                  end: 1,
                  issue: "Canned dev-shim issue.",
                  suggestion: paragraph[0].toUpperCase(),
                },
              ]
            : [],
        );
      }
      // Null here crashes the tree when the reply is spread into turns. The reply
      // is drip-fed through `onEvent` (the live Channel here) to exercise streaming.
      if (cmd === "ai_agent_message") {
        const { message = "", onEvent } =
          (args as unknown as {
            message?: string;
            onEvent?: { onmessage?: (event: unknown) => void };
          }) ?? {};
        const reply = `Canned dev-shim reply to: ${message}`;
        return new Promise((resolve) => {
          let sent = 0;
          const timer = setInterval(() => {
            const next = Math.min(sent + 3, reply.length);
            onEvent?.onmessage?.({
              type: "delta",
              text: reply.slice(sent, next),
            } satisfies StreamEvent_Serialize);
            sent = next;
            if (sent >= reply.length) {
              clearInterval(timer);
              resolve([
                { kind: "User", text: message },
                { kind: "Assistant", text: reply },
              ]);
            }
          }, 30);
        });
      }
      // Real format handling (PDF, spreadsheets) needs the native side.
      if (cmd === "pick_attachment_files") {
        return Promise.resolve([
          {
            kind: "text",
            name: "dev-shim-notes.md",
            content: "Canned dev-shim attachment content.",
            truncated: false,
            path: "attached/dev-shim-notes.md",
          } satisfies ChatAttachment,
        ]);
      }
      // Nothing waiting to open in this window.
      if (cmd === "take_pending_window_paths") return Promise.resolve([]);
      return Promise.resolve(null);
    },
    // As the real runtime: the callback is parked on window under `_<id>`.
    transformCallback: (cb?: (response: unknown) => void) => {
      const id = nextCallbackId++;
      w[`_${id}`] = cb ?? (() => {});
      return id;
    },
    // As the real runtime, a callback let go is gone: kept, it held its
    // listener's closure - a closed editor with all its document - for good.
    unregisterCallback: (id: number) => {
      delete w[`_${id}`];
    },
    plugins: {},
  };
  // Without this, StrictMode's remount leaves stale handlers that one emit
  // fires twice.
  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: (event: string, id: number) => {
      listeners.set(
        event,
        (listeners.get(event) ?? []).filter((h) => h !== id),
      );
      delete w[`_${id}`];
    },
  };
  // For an e2e mock that plays the model: calls named and settled as the backend would.
  w.__devNameCall = namedCall;
  w.__devSettle = settledArguments;
  // Whether anything listens for `event` yet: one sent before is lost.
  w.__devListening = (event: string) => (listeners.get(event) ?? []).length > 0;
  w.__devEmitTauriEvent = (event: string, payload?: unknown) => {
    for (const id of listeners.get(event) ?? []) {
      (w[`_${id}`] as ((e: unknown) => void) | undefined)?.({
        event,
        id,
        payload,
      });
    }
  };
}
