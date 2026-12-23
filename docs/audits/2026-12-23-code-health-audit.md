# Code health audit

Date: 2026-12-23  
Baseline: `main` at `a0b40b22`  
Scope: Windows desktop application, with shared frontend and Rust code.

The audit read `RULE.md`, `AGENTS.md`, `CONTRIBUTING.md` and the architecture,
testing and storage documents before inspecting the code. Three read-only
review passes covered frontend correctness, Rust/backend security and
cross-cutting quality. The main review then rechecked every reported issue
against the current files, removed unsupported claims and tested the export
CSS path in Chromium.

The codebase at this revision contains about 151,000 lines of TypeScript/TSX
in 1,132 files and 86,000 lines of Rust in 352 files. No application source
was changed for this audit.

## Severity

| Level | Meaning                                                                                                                      |
| ----- | ---------------------------------------------------------------------------------------------------------------------------- |
| P0    | Critical: broad, immediate data loss or compromise with no meaningful precondition                                           |
| P1    | High: exploitable security boundary break, likely data loss, or a required build/check/release gate failure                  |
| P2    | Medium: edge-case corruption or inconsistency, security with a narrower precondition, or a significant functional regression |
| P3    | Low: limited-impact accessibility, lifecycle, cleanup, performance and maintainability issues                                |

No P0 issue was confirmed. The findings below contain 9 P1, 9 P2 and 5 P3
items.

## High priority

### P1-01 — Exported HTML is not inert

**Evidence**

- `src/export/standalone-html.ts:164` copies a Markdown link destination
  through `linkHref` directly into `href`. `src/editor/markdown/link-syntax.ts:241`
  does not reject `javascript:`, so an exported
  `[click](javascript:...)` link remains executable.
- `src/export/standalone-html.ts:46` collects CSSOM `cssText` from every
  stylesheet. `src/export/standalone-html.ts:357` interpolates that text
  directly into a `<style>` element.
- User CSS and imported themes enter the live document verbatim at
  `src/theme/apply-appearance.ts:187` and `src/theme/apply-appearance.ts:262`.
- `src/export/export-step.ts:11` is now a no-op. The previous implementation
  ran DOMPurify when an export hook changed HTML; removing the extension
  system also removed the last export sanitisation boundary.

**Trigger and impact**

Export a document containing a `javascript:` link and click it in the
exported file. A CSS rule such as
`.x::after { content: "</style><script>…</script>"; }` in Custom CSS or an
imported theme can also close the generated `<style>` element. Nothing
executes in the live app, but the standalone `.html` file executes the
injected script when opened. The same unsanitised string is passed to the
PDF renderer by `src/export/exporters.ts:217` and
`src/export/exporters.ts:275`.

Chromium confirmed that CSSOM serialisation preserves the `</style>` string
and that reparsing the generated page sets the injected global. This is not
only a DOM-string observation.

**Recommended fix**

Sanitise the complete standalone HTML unconditionally at the final export
boundary, with an explicit URL-scheme allowlist for links. Escape or reject
`</style` in every stylesheet fragment, including `layoutCss`, and add a
restrictive CSP meta element as defence in depth. Remove the no-op
`finishExportPage` abstraction once the sanitisation belongs in the real
export pipeline.

### P1-02 — A file load can overwrite text typed while the read is in flight

**Evidence**

- `src/app/useFileOpening.ts:193` awaits `readDocument(path)` and then calls
  `updateTab(tabId, { ...doc, reloadKey })` without checking whether the
  target tab changed while the read was pending.
- The same path is used for an untouched start tab and for a clean preview
  tab (`src/app/useFileOpening.ts:214`).

**Trigger and impact**

Open a file from a slow folder, UNC share or Word conversion target, then
type in the current untouched or preview tab before the read returns. The
completed load replaces the new text and changes `reloadKey`, remounting the
editor. A three-second draft timer will normally not have fired yet, so the
typed text is lost.

**Recommended fix**

Capture a tab content/version token before the await. After the await, only
replace the tab if that token and its clean state are unchanged. Otherwise
open the file in a new tab or keep the draft and show the conflict. Add a
deferred-`readDocument` test that types during the pending read.

### P1-03 — Draft snapshots are deleted before the recoverable data is verified

**Evidence**

- `src-tauri/src/commands/drafts.rs:61` removes every snapshot file while
  building the result, before the frontend has processed it.
- `src/document/startup-restore.ts:126` reads the referenced source file
  only after `takeDraftSnapshots()` has completed. If `readDocFromDisk`
  fails, the loop silently skips the snapshot (`src/document/startup-restore.ts:140`).

**Trigger and impact**

A crash snapshot exists for a saved document. At the next launch the source
file is temporarily unavailable because a removable/network drive is
disconnected, the file was moved, or permissions changed. Rust has already
deleted the snapshot; the frontend then fails to read the file and discards
the only copy of the unsaved text. A frontend crash between the
`takeDraftSnapshots` response and tab construction has the same result.

**Recommended fix**

Use a two-phase handshake: list/claim snapshots without deleting them, then
delete each snapshot by id only after the frontend has restored it or
explicitly discarded it. If the source file cannot be read, preserve the
snapshot as an untitled recovered draft and show why its original path
could not be checked.

### P1-04 — Disabling draft recovery leaves stale snapshots that can return later

**Evidence**

- `src/document/draft-autosave.ts:71` checks `if (!enabled)` and returns
  before the clean-tab snapshot cleanup loop at `:86`.
- Cancelling timers while disabled removes the timer entries. After
  re-enabling, a clean tab's `timers.cancel(id)` returns false and does not
  call `clearDraftSnapshot` (`src/document/draft-autosave.ts:86`).
- The next launch still claims any old snapshot at
  `src/document/startup-restore.ts:126`.

**Trigger and impact**

Let recovery write a snapshot, turn recovery off, save newer content while
it is off, then later turn recovery on and restart. The old snapshot is
still in the drafts directory. Because it differs from the newer file on
disk, it is offered as recovered work; accepting it can roll the document
back to older text.

**Recommended fix**

Process clean/removed tabs and clear their snapshots even when new snapshot
scheduling is disabled. Disabling recovery should either clear existing
snapshots after confirmation or record a recovery-disable watermark so
launch ignores older snapshots. Add a test for snapshot → disable → save →
enable → restart.

### P1-05 — Office and EPUB extraction has no decompressed-size budget

**Evidence**

- `src-tauri/src/extract/xml.rs:229` reads each ZIP entry with
  `read_to_end` and no declared or actual limit.
- DOCX, PPTX and EPUB call that helper for XML, note parts and pictures
  (`src-tauri/src/extract/docx.rs:36`, `src-tauri/src/extract/pptx.rs:27`,
  `src-tauri/src/extract/epub.rs:34`).
- `MAX_SOURCE_BYTES` at `src-tauri/src/extract/mod.rs:27` has no central
  enforcement in `document_text` (`:61`). The CLI reads metadata at
  `src-tauri/src/cli/local.rs:76` but does not reject a large source before
  `document_text` at `:80`; the HTML branch reads the entire file at
  `src-tauri/src/extract/mod.rs:69`.

**Trigger and impact**

Open or attach a small `.docx`, `.pptx` or `.epub` whose XML or embedded
picture expands to a very large amount of data. The process can exhaust
memory or spend a long time in a background parser; extracted pictures can
also consume large disk space. The CLI can additionally feed an oversized
HTML or PDF file directly into its parser.

**Recommended fix**

Centralise source-size checks in `document_text`, then enforce both a
per-entry and cumulative decompressed-byte budget with `take(limit + 1)`.
Return a clear "too large" result instead of reading until OOM. Reuse the
existing bounded-ZIP pattern in
`src-tauri/src/ai/project/references_import.rs:9`, and add a compressed
repetition test rather than a large fixture.

### P1-06 — `.moxie` links can escape the project boundary for AI reads and writes

**Evidence**

- `src-tauri/src/ai/workspace.rs:38` constructs `.moxie/<rel>` and only
  checks `is_file()`, which follows links.
- Instruction and style files are read through that path at
  `src-tauri/src/ai/workspace/layers.rs:112` and
  `src-tauri/src/ai/workspace/layers.rs:122`.
- Style learning copies and writes the profile at
  `src-tauri/src/ai/project.rs:251`.
- `src-tauri/src/atomic.rs:44` canonicalises an existing target explicitly
  so that writes go through a symlink.

**Trigger and impact**

Open an untrusted project containing a `.moxie` junction/symlink or a
linked `agent.md`, `style.md` or library entry. AI request assembly can
read a file outside the project and send up to 12,000 characters to the
provider. Choosing "Learn my style" with a linked `style.md` writes the
generated profile to the link target. This breaks the documented project
containment boundary.

**Recommended fix**

Canonicalise the project root and `.moxie` directory and reject any
reparse-point/symlink component or canonical target outside the root. Use
no-follow opens and no-follow atomic replacement for project-managed files,
and validate the parent directory again immediately before rename. Cover
both a linked directory and a linked file in platform tests.

### P1-07 — Provider API keys survive cross-host redirects in custom headers

**Evidence**

- The shared clients at `src-tauri/crates/aicompat/src/http.rs:44` use
  reqwest's default redirect policy.
- `src-tauri/crates/aicompat/src/providers/custom.rs:42` sends
  `x-goog-api-key`; `src-tauri/crates/aicompat/src/providers/anthropic.rs:45`
  sends `x-api-key`; generated-image requests send `x-goog-api-key` again at
  `src-tauri/crates/aicompat/src/images/mod.rs:303`.
- The locked `reqwest 0.12.28` (`src-tauri/Cargo.lock:3513`) removes only
  `Authorization`, `Cookie`, `Proxy-Authorization` and
  `WWW-Authenticate` when the host or port changes
  (`redirect.rs:239`).

**Trigger and impact**

An Anthropic/Google-compatible or configured image endpoint responds with
a redirect to another host, including a plain-HTTP destination. Reqwest
removes standard auth headers but preserves the custom key header. The
destination receives a usable API key.

**Recommended fix**

Do not follow redirects automatically on authenticated provider requests.
Either reject redirects or follow only same-origin HTTPS redirects after
explicit validation, and strip every auth header before a hop. Add a local
test server that redirects to a second origin and asserts that no key
header reaches it.

### P1-08 — The required check gate is red on the current revision

**Evidence**

- `src/ui/spacing-grid.test.ts:31` enforces the documented 4px spacing
  contract. Current CSS fails it at:
  - `src/ai/chat/inline-chat.css:217` (`padding: 0 6px`)
  - `src/ai/chat/inline-chat.css:349` (`gap: 6px 8px`)
  - `src/ai/chat/panel/agent-panel.css:229` (`padding: 6px 12px`)
  - `src/ai/chat/panel/MemoryView.css:25` (`margin-top: 10px`)
- Running the same arguments as `scripts/check-duplicates.mjs` directly
  through `node_modules/jscpd/run-jscpd.js` found 17 clones. The allowlist
  accounts for 16; the new duplicate is
  `src-tauri/src/commands/update/download/runtime.rs:65` and `:85`
  (107 tokens).
- The Windows `.bin` shim failure documented in `RULE.md` masks that
  duplicate failure locally, while Linux CI runs the JavaScript entry point
  and exits non-zero.

**Trigger and impact**

`npm test` fails deterministically on the spacing tests, and the Linux
`npm run check` job fails on the unregistered duplicate. This blocks the
required validation path even without a product-code change.

**Recommended fix**

Move the four values to scale/spacing tokens that satisfy the existing
contract and factor the repeated update-installer containment check into
one helper. Do not update the test expectation or add an allowlist entry
for the new duplicate.

### P1-09 — Gitee sync pushes before it validates release inputs

**Evidence**

- `scripts/sync-to-gitee.ps1:95` pushes `main` and all tags before checking
  `Tag` at `:105`, `Assets` at `:108`, `NotesFile` at `:124`, or each asset
  at `:145`.

**Trigger and impact**

For example, `pwsh scripts/sync-to-gitee.ps1 -Tag v1.4.2` with no
`-Assets` pushes code and tags to the remote and only then throws "Assets
requires at least one installer file". A mistyped notes or asset path can
also leave a created release or a partially updated remote state. The
operation that looks like a validated release request has already produced
an external side effect.

**Recommended fix**

Perform a single preflight before the first network or Git write:
validate the mutually exclusive action, tag format, asset count and file
existence, notes file, output paths and release guard. Only after all checks
pass should the script push and call the Gitee API.

## Medium priority

### P2-01 — A failed post-migration write still marks the tab saved

**Evidence**

`src/app/useSaveTabs.ts:99` writes the document, runs
`migrateDraftImages`, then performs a second write inside a `try/catch`.
The catch at `:126` only logs. The code then sets `savedContent` to the
migrated text and points the tab at the new path at `:131`.

**Trigger and impact**

The first write succeeds and pictures are moved, but the second write fails
from a transient lock, disk-full condition or permission change. The file
still contains the pre-migration image paths, while the tab is clean and
records the migrated content as saved. Closing the tab then loses the
unwritten correction and can leave broken image links.

**Recommended fix**

Make the migrated write part of the save result. If it fails, keep the tab
dirty, do not update `savedContent` as if it succeeded, and report the
failure. Where possible, stage or roll back picture moves with the document
content so a partial migration is visible and recoverable.

### P2-02 — Closing a folder can leave the active tab pointing at a removed tab

**Evidence**

- `src/app/useWindowDocuments.ts:171` calls `removeTab(id)` in a loop over
  `folderTabsToClose`.
- Each `removeTab` reads the render-time `tabsRef.current` at
  `src/app/close-flow.ts:67`; React has not rendered between loop calls.
- `MainPane` shows an editor only when its tab id equals `activeTabId`
  (`src/app/MainPane.tsx:228`).

**Trigger and impact**

With tabs `[A(outside), B(folder), C(folder, active)]`, closing the folder
closes B then C. The second call computes the remaining ids from stale
data and can select B, which is also being removed. The final list contains
only A, active id is B, and every mounted tab has `display: none` until the
user clicks a tab.

**Recommended fix**

Make close-folder a single functional state update that removes all
selected tabs and selects the active tab from the final remaining list.
Keep the selection calculation in the same reducer/updater and add this
three-tab case as a test.

### P2-03 — Proxy-enabled generated-image downloads can be redirected to private networks

**Evidence**

- `src-tauri/crates/aicompat/src/images/fetch.rs:65` installs the
  public-address DNS resolver only when no proxy is configured.
- With a proxy, the initial hostname is resolved once at `:98`; redirects
  go through `check_url` at `:69`.
- `check_url` at `:29` validates scheme and literal/local host names, but
  does not resolve the redirect hostname.

**Trigger and impact**

An image service returns a public URL that redirects to an attacker-owned
hostname which resolves to loopback or a private address. With a proxy
configured, the redirect passes the syntactic check and the proxy connects
to the private destination. DNS rebinding between the one local lookup and
the proxy's lookup has the same boundary problem.

**Recommended fix**

Follow redirects manually for image downloads and perform a fresh public
address/DNS check for every hop. Under a proxy, reject cross-host redirects
or require a small explicit host allowlist; if the proxy resolves names
remotely, do not treat a local preflight resolution as the connect-time
guarantee. Add a redirect-to-private test.

### P2-04 — Agent fallback can run after tools already had side effects

**Evidence**

`src-tauri/src/ai/agent/mod.rs:309` matches `run_agent_loop` errors and
falls back to `flattened_chat_turn` for any error from a provider that
supports the fallback (`:322`). The inner streaming fallback has an
`emitted` guard at
`src-tauri/crates/aicompat/src/providers/agent_provider.rs:163`, but the
outer agent fallback has no equivalent protection.

**Trigger and impact**

Step one emits events and executes a tool such as `propose_edit`; step two
then returns a network error or 500. The outer code retries the request as
a tool-less chat using the original history. The user can receive a second
answer, while the returned turns no longer contain the first step's tool
calls/results. Chat history and pending-proposal state can then disagree
with what was already shown or persisted.

**Recommended fix**

Track whether any event, tool call or tool result has been emitted. Fall
back only when that set is empty and the error is classified as unsupported
tools/streaming. Propagate all later errors unchanged. Add a two-step fake
server whose first step succeeds with a tool call and whose second step
fails.

### P2-05 — Kept-proposal pictures are removed before the JSON commit

**Evidence**

`src-tauri/src/ai/kept_proposals.rs:147` runs `keep_pictures` before writing
the new proposal JSON at `:162`. `keep_pictures` deletes files not in the
new list at `:86`. The delete-proposal branch also removes pictures before
removing the JSON at `:174`.

**Trigger and impact**

A disk-full, permission or crash failure after picture cleanup but before
the JSON write leaves the old JSON referring to deleted images. For a
deletion, picture cleanup can succeed while the JSON remains, so the
proposal comes back with missing images.

**Recommended fix**

Write new pictures into a staging/versioned directory, atomically commit
the JSON that references them, then garbage-collect old pictures. For
deletion, atomically remove the JSON first, then delete its pictures.
Inject failures at each step in tests.

### P2-06 — Persistent undo history does not follow sidebar moves

**Evidence**

- The backend command and frontend wrapper exist at
  `src-tauri/src/commands/undo_files.rs:143` and
  `src/platform/ipc-files.ts:239`, but the wrapper is never called.
- Sidebar rename and drag call `onEntryMoved`
  (`src/sidebar/useRowMenu.ts:43`, `src/sidebar/useRowDrag.ts:123`);
  `src/app/useDocumentActions.ts:41` updates open tabs and chat bindings
  only.
- The folder-prefix match at `src-tauri/src/commands/undo_files.rs:66`
  appends `/`, so Windows backslash paths do not match folder descendants.

**Trigger and impact**

Move or rename a file/folder after its editor was released. The saved undo
history stays keyed to the old path. Reopening the document starts without
that history, and the orphan remains until the 30-day sweep. Even after
wiring the existing command, Windows folder moves would still miss most
entries.

**Recommended fix**

Call `undoFiles.move(from, to)` from the shared `entryMoved` flow, including
rename. Make the Rust prefix match platform-aware or compare normalised
path components, and add Windows path/folder-move tests.

### P2-07 — Immersive mode has an async full-screen race

**Evidence**

`src/app/useImmersiveMode.ts:35` awaits `isFullscreen()` before setting
`tookFullScreen` and before calling `setFullscreen(true)`. `setMode` at
`:52` starts this work without serialising it with the following toggle.
The exit branch at `:43` sees the old flag.

**Trigger and impact**

Enter immersive mode and exit before the first `isFullscreen()` promise
settles. The exit path does not call `setFullscreen(false)` because
`tookFullScreen` is still false. The first promise then resolves, sets the
flag and enters full screen after the UI has already left immersive mode.
The resize listener is also gone, so the chrome and native full-screen
state stay out of sync until another action.

**Recommended fix**

Use a monotonically increasing request token (or a serialised state
machine) for all mode/full-screen reads and writes. Re-check the latest
desired mode after every await, including the initial launch probe. Add
deferred-promise unit tests for enter-then-exit and launch-probe races.
Native Windows behaviour still needs a built-app check after the fix.

### P2-08 — The round-trip shard runner can pass after a shard crashes

**Evidence**

- `scripts/roundtrip-corpus/run.mjs:26` resolves the shard promise from
  the child's `exit` event without inspecting the exit code or signal.
- Missing reports only print a warning at `:57`.
- The final exit code at `:133` depends only on failures found in reports
  that did load.

**Trigger and impact**

A Vitest shard is killed for OOM, times out or crashes before writing its
report. The runner silently treats its results as empty and can exit 0 with
an incomplete file count. A corpus regression in the crashed shard is
reported as success.

**Recommended fix**

Record each child's exit code/signal, require exactly one fresh report per
shard and fail on missing or stale reports. Compare expected and observed
shard ids/counts, and make the summary explicit about incomplete runs.

### P2-09 — Failed corpus refreshes leave stale manifest paths

**Evidence**

`scripts/roundtrip-corpus/fetch.mjs:212` renames the old source directory
aside before attempting a new clone/download. On failure the catch at
`:311` continues without restoring the directory or removing the previous
manifest entry. The manifest is written back unchanged at `:346`.

**Trigger and impact**

Refresh one previously downloaded corpus while the network or Git clone
fails. Its files now live under `cache/old`, but the manifest still points
at `sources/<name>/...`; the reported total also counts files that cannot
be opened. Later round-trip runs silently lose that source or fail with
confusing missing-file errors.

**Recommended fix**

Build a candidate source into a new directory and update the manifest only
after extraction succeeds. On failure, restore the old directory or remove
that source from the new manifest and report the failed count. Validate
every manifest path before returning success.

## Low priority

### P3-01 — Submenu Home/End keys move focus to the parent menu

**Evidence**

The submenu key handler at `src/ui/ContextMenu.tsx:355` handles arrows,
Escape, ArrowLeft and Tab, then returns for Home/End without stopping
propagation. The portal event bubbles through the React tree to the parent
handler at `:126`, which focuses the parent menu's first or last row.

**Trigger and impact**

Keyboard users opening a submenu and pressing Home or End jump out of the
submenu while it remains visually open. The normal submenu navigation
model is broken for those keys.

**Recommended fix**

Handle Home/End inside the submenu, focus the first/last submenu row and
call `preventDefault()` plus `stopPropagation()`. Add a keyboard navigation
test for submenu rows.

### P3-02 — Settings search mounts hidden interactive pages with side effects

**Evidence**

`src/settings/SettingsPanel.tsx:104` creates searchable page renderers and
`src/settings/SettingsSearch.tsx:74` mounts every page inside a hidden
container while searching. `indexing` is passed to pages, but many page
components do not use it: General calls CLI/default-editor IPC and adds a
window `focus` listener (`src/settings/sections/general.tsx:28`,
`src/settings/sections/general.tsx:73`), and provider rows query each API
key status (`src/settings/sections/provider-auth.tsx:224`).

**Trigger and impact**

Opening search mounts every page, so hidden pages issue IPC and register
listeners that the visible page also registers. Closing and reopening
search repeats those effects. The impact is currently small, but it creates
duplicate work and makes future page side effects run without the page
being visible.

**Recommended fix**

Separate searchable metadata from interactive page rendering, or give pages
a real static/indexing mode that skips IPC, state subscriptions and global
listeners. Add a test that searching does not call page-side-effect APIs.

### P3-03 — Theme export has an unhandled failure path and no busy guard

**Evidence**

`src/settings/sections/theme.tsx:51` calls `exportSaveDialog` before the
`try` block at `:112`, and the button at `:265` calls the async function
with `void`. A rejected dialog/IPC call becomes an unhandled rejection and
the user sees no error. The action is not protected by the existing
`useThemeAction` busy lock, so multiple save dialogs can open.

**Trigger and impact**

A failed dialog or backend call produces a silent rejected promise; rapid
clicks can start overlapping exports. Normal success is unaffected.

**Recommended fix**

Run the whole export operation through the existing busy/error wrapper,
place the dialog call inside the error boundary and handle reveal failures
separately as non-fatal.

### P3-04 — Ten locale files retain 490 dead translation entries

**Evidence**

The English locale defines 1,248 keys. Excluding the five dynamically
selected `completionTone_*` keys and searching all runtime TypeScript/TSX
outside `src/i18n/locales/` initially left 50 candidates. A cross-check of
Rust found that the tray menu reads `trayOpenMoxie`, so the verified dead set
is 49 keys, all present in each of the 10 locale files. Examples include
`completionCommands` (`src/i18n/locales/en.ts:635`), `aboutMoxie` (`:657`),
`updateChannelLabel` (`:674`), `backToStableLabel` (`:720`),
`themePreviewEnlarge` (`:1423`), `floatingFold` (`:1425`) and
`webPageAddress` (`:1441`), along with the old update-source/web-page/floating
families.

**Trigger and impact**

There is no runtime failure, but every locale carries obsolete UI copy and
future translators have to maintain it. The removed features also look
supported when reading the string table.

**Recommended fix**

After a product check that none of these keys is intentionally reserved,
remove the 49 keys from `en.ts`, the other nine locales and any related
type/test fixtures. A small reference check can keep future dead-key drift
out.

### P3-05 — Residual no-op and duplicate maintenance debt

**Evidence**

- `src/export/export-step.ts:11` is a no-op async layer called by both HTML
  and PDF export. It should be removed or replaced with real final
  sanitisation as part of P1-01.
- `scripts/sync-to-gitee.ps1:82` has identical `if` and `else` branches for
  array and scalar entries.
- The existing jscpd allowlist in `scripts/check-duplicates.mjs:29` still
  accounts for 16 historical clone instances, including authentication
  adapters, writing-rule tables and editor helpers.

**Trigger and impact**

These items do not change the current result by themselves, but they add
unnecessary code paths and make the duplicate/dead-code baseline harder to
read. The remaining allowlisted clones are deliberate debt, not new
violations.

**Recommended fix**

Remove the no-op export layer with the sanitisation fix, simplify the
identical Gitee branch, and reduce allowlisted copies only when touching
the relevant subsystem. Prefer shared pure helpers where the implementations
are truly equivalent; do not force provider- or language-specific tables
into one abstraction solely to lower the count.

## Remediation plan

Started on 2026-12-23. A phase is checked only after its code changes,
focused tests and related checks pass.

- [x] **Phase 1 — Stop data loss and script execution:** P1-01, P1-02,
      P1-03, P1-04 and P2-01; add deferred-promise and failure-injection tests.
      _Completed 2026-12-23: export sanitisation, typed-while-loading guard,
      two-phase draft acknowledgement, recovery-disable cleanup, staged image
      migration and focused tests._
- [x] **Phase 2 — Close security boundaries:** P1-05, P1-06, P1-07, P2-03
      and P2-05; test against real symlinks/junctions, redirect servers and
      bounded ZIP inputs. _Completed 2026-12-23: central extraction budgets,
      project-root containment, same-origin provider redirects, proxy-safe
      image redirects and staged proposal-picture commits._
- [x] **Phase 3 — Restore release and validation gates:** P1-08 and P1-09,
      then P2-08/P2-09. _Completed 2026-12-23: spacing and Clippy gates,
      duplicate extraction, Gitee preflight, shard exit/report checks and
      atomic manifest refresh._
- [x] **Phase 4 — Fix user-visible state bugs:** P2-02, P2-04, P2-06, P2-07
      and P3-01. _Completed 2026-12-23: batch close-folder selection, effect
      tracking for agent fallback, undo-history moves, serialised immersive
      mode and submenu Home/End handling._
- [x] **Phase 5 — Clean up:** P3-02, P3-03, P3-04 and P3-05.
      _Completed 2026-12-23: guarded search-index side effects, busy/error-safe
      theme export, removed 490 dead locale entries, real export finalisation
      and simplified Gitee list handling; the remaining allowlisted clones are
      historical debt left for the subsystems that own them._

## Remediation verification

- `npm run typecheck`, `npx eslint src scripts e2e --max-warnings 0`,
  `npm run format:check`, `knip`, cycle checks, code-shape checks, README
  checks, version checks, updater-manifest checks and the NSIS-template check
  passed.
- Full `npm test` on local Node `26.13.0`: 3,597 passed, 114 skipped and 2
  failed. Both failures are the known Node 26 localStorage/jsdom baseline
  (`start-project.test.ts` and the `saveFolder` case in `useSaveTabs.test.ts`);
  the three spacing failures and the concurrent key-table timeout from the
  audit baseline are gone. Project CI uses Node 22 from `.nvmrc`.
- `cargo test --workspace -- --test-threads=1` with an independent
  `TEMP`/`TMP` directory: 148 `aicompat` tests and 853 app tests passed,
  28 ignored; doc tests passed.
- `cargo clippy --workspace --all-targets -- -D warnings` passed with the
  MSVC toolchain.
- `npm run build` passed; the entry chunk is 642.59 kB, below the 1.25 MB
  startup budget.
- Chromium E2E: `settings-search`, `context-submenu`, `open-folder`,
  `pdf-export`, `settings` and `autosave` passed, 46/46.
- Direct jscpd run: 16 clones, all allowlisted; the new `runtime.rs`
  duplicate is gone. Node syntax checks and the PowerShell parser check
  passed.

The native Windows app was not launched, in line with `AGENTS.md`. The
immersive full-screen race and real symlink/junction cases have focused unit
coverage, but still need a built-app check before release.

## Audit baseline verification

- `npm run typecheck`: passed.
- `npx eslint src scripts e2e --max-warnings 0`: passed for tracked source.
  The repository-wide `npm run lint` was blocked only by the ignored local
  file `.tmp/strip-i18n.cjs`.
- `npx knip --no-progress`: passed.
- `node scripts/check-cycles.mjs`: passed, 0 cycles.
- `node scripts/check-code-shape.mjs`: passed.
- `cargo clippy --workspace --all-targets -- -D warnings`: passed with the
  installed stable MSVC toolchain.
- `npm test` on local Node `26.13.0`: 3,575 passed, 113 skipped and 6
  failed. Three failures are the deterministic `spacing-grid` failures
  reported in P1-08; two are the known Node 26 localStorage/jsdom failures
  recorded in `RULE.md`; one `key-table` test timed out under concurrent
  load. Project CI uses Node 22 from `.nvmrc`.
- Direct jscpd run: 17 clones, 16 allowlisted and the new `runtime.rs`
  duplicate in P1-08.
- Chromium CSSOM reproduction: confirmed that a CSS string can carry
  `</style><script>…</script>` through `cssText` and execute after the
  generated HTML is reparsed.

The audit did not run the installed Moxie application or use a real user's
data, in line with `AGENTS.md`. Native-only behaviour such as immersive
full-screen races and symlink/junction handling still needs targeted tests
and a built-app check after fixes.

## Excluded or unconfirmed findings

- `useWindowCloseGuard` calls `event.preventDefault()` after an `await`.
  Tauri's close-requested handler awaits the callback before checking
  prevention, so this is not a current bug.
- The jscpd Windows shim ENOENT, Node 26 localStorage failures, and the
  size/duplicate script path-separator issues are already documented
  environment constraints in `RULE.md`. They were excluded except where
  direct evidence showed a deterministic current-source failure.
- The close-tab path history push occurs before the confirmation prompt, but
  `takeClosedPath` skips paths that are still open. The impact is limited to
  stale internal stack entries, so it was not promoted as a user-visible
  finding.
- The updater's normal host/HTTPS/hash checks and second hash verification
  before launch were reviewed and did not yield a confirmed issue at this
  revision.
