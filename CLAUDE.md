# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**Read [AGENTS.md](AGENTS.md) first and follow it.** It is this repository's guide for every AI coding assistant: the map of where things are, the rules that have gone wrong before, and pointers into [CONTRIBUTING.md](CONTRIBUTING.md) and `docs/dev/`. This file only adds the command quick-reference and the architecture big picture; where anything here and AGENTS.md disagree, AGENTS.md (and the docs it points to) win.

## Commands

```sh
npm install                 # Node 22+ (see .nvmrc), Rust via rustup
npm run tauri dev           # the full app with hot reload (what "跑起来" means)
npm run dev                 # frontend only in a browser; Tauri IPC stubbed by src/dev/tauri-shim.ts —
                            # fine for UI work, not for anything touching the backend
npm run tauri build         # installers; NSIS output lands in src-tauri/target/release/bundle/nsis/
npm run check               # typecheck + lint + unit tests + format + all structural checks
npm run check:quick         # while working: only for the files you changed
npm run check:native        # Rust side: rustfmt, clippy (warnings as errors), cargo tests
npm run check:all           # everything; run before saying a change is done / opening a PR

npm test                    # vitest unit + editor integration tests
npx vitest run src/foo/bar.test.ts        # one file
npx vitest run src/editor/keys/           # one folder
npm run test:e2e            # Playwright flows in Chromium (first time: npm run setup:e2e)
npx playwright test e2e/foo.spec.ts -g "case name"   # one e2e flow
npm run bindings            # regenerate src/platform/bindings/ after adding a Rust command
```

Rules that go with the commands:

- Never edit generated files by hand: `src/platform/bindings/`. Checks fail while they are stale.
- Never change CI/test config (`eslint.config.js`, `playwright*.config.ts`, `vite*.config.ts`, `scripts/check-*.mjs`, `e2e/helpers.ts`, a test's expectation) to make a check pass. Fix the code; if a check is wrong, that's its own change.
- Test with throwaway data folders, never a real user's data, and never run an installed Moxie for testing.

## What the code is

Moxie is a Markdown editor for desktop + iPhone/iPad, built with Tauri 2. It is a fork of [Textus](https://github.com/CatVinci-Studio/Textus) — where a name is still `textus` in the code (CLI, updater manifest), it is upstream's, kept for compatibility.

Three pieces:

- **`src/`** — React + TypeScript frontend. The document is edited in Milkdown (ProseMirror); source mode is CodeMirror 6.
- **`src-tauri/src/`** — Rust backend: windows, files, drafts, menus, updater, AI agent.
- **`src-tauri/crates/aicompat/`** — the AI provider client (agent loop, provider APIs), deliberately with no Tauri dependency so it can run outside the app.

## Architecture

### Frontend layers (enforced by ESLint — `npm run lint` fails on a wrong import)

```
shell     app/ document-view/ lazy/ playground/ help/     may import anything
features  ai/ clipboard/ document/ editor/ export/ links/
          mobile/ onboarding/ settings/ sidebar/ theme/   each other + ui/ + base; never the shell
ui        ui/                                             base only
base      platform/ utils/ i18n/ storage/ prefs/          each other; never ui/, a feature or the shell
```

Two special cases the layers table doesn't show:

- **`editor/` never imports `ai/`, `document/`, `export/`, `links/`, `mobile/`, `onboarding/`, or `sidebar/`** — the Markdown editor stands alone; features attach to it via `editor/extension-points.ts`.
- **Only `src/platform/` and `src/dev/` import `@tauri-apps/*`** — each platform module has a browser stand-in, so the same code runs in a plain browser (`MOXIE_BROWSER`).

The frontend reaches Rust **only** through `src/platform/`: typed commands via tauri-specta-generated bindings (`npm run bindings`), events via `platform/events.ts`.

### The two composition points

`app/App.tsx` (the window) and `document-view/MilkdownEditor.tsx` (one tab's editor with every AI surface attached) are kept as compositions of hooks and components living beside them (`app/useWindow*.ts`, `document-view/use*.ts`). When adding to them, add a hook or component the same way — don't grow the files. A file is at most 500 lines, a component at most 8 hooks, pure logic apart from side effects; `npm run check` enforces this.

### Provider differences are data

What one AI provider does differently (parameter, name, model list, sign-in) lives in the catalog (`src-tauri/src/ai/catalog.rs`), `aicompat`'s `capabilities.rs`, or a table beside the code that reads it. Outside a provider's own adapter in `aicompat`, no code compares a provider id.

### Rust ↔ TypeScript contracts

Any shape that exists on both sides (`ChatAttachment`, `AgentTurn`, `StreamEvent`, the chat-window protocol) carries a comment on each side naming the other. Change both together.

### Tests: lowest layer that catches the mistake

- Pure logic → unit test next to the file (`x.test.ts`).
- "What a key / a paste does to the document" → editor integration test with `src/document-view/editor-view-kit.ts` (`openView(markdown)`, `press("Mod+b")`, `paste(...)`, `markdown()`).
- What only a browser shows (focus, menus, scrolling, layout) → `e2e/*.spec.ts` in Chromium; WebKit-different behaviour goes in `WEBKIT_SPECS`.
- Native behaviour (window bar, drag regions, file dialogs, IME) → only the built app shows it; say in the PR what you ran by hand.

Every user-visible string goes into **all ten locale files** in `src/i18n/locales/` (en, zh, zh-Hant, ja, ko, es, fr, de, ru, pt); `npm run check` fails if one is missing. New keys go beside the keys of the same feature, not at the end of the file.

### CSS and themes

Component CSS reads design tokens only (`--ui-*`, `--doc-*`, `--shape-*`, `--text-*`…); a raw colour, radius or font size is a review comment. The document's look is a cascade layer (`theme/content-base.css`) so imported Typora themes and Custom CSS win over it. WebView2 can be as old as Chromium 105: newer CSS goes behind `@supports`.

## Branches and commits

Work goes to `main` from a branch, never pushed directly; commit messages are plain English sentences saying what changed (not Conventional Commits). A pull request that changes something user-visible adds a release note as its own file under `docs/releases/next/`, never an edit to `docs/releases/X.Y.Z.md`. Documentation and release notes are English.
