# Roadmap

[简体中文](ROADMAP.zh.md)

This is what Moxie is working on and what could come next. There are no
dates on purpose: this is a single-maintainer Windows fork, and things ship
when they are good.

## What Moxie is

Moxie is a fork of [Textus](https://github.com/CatVinci-Studio/Textus) by
CatVinci Studio, maintained for Windows only: one NSIS installer, updated
from Gitee first with GitHub as the fallback. The AI features, the writing
rules engine and the performance work below are this fork's own.

## Done recently

- **Performance pass.** Find and Replace All, bulk edits, save round trips,
  startup warmup, editor memory and long-document caret work measured
  against the SLOs in
  [the performance plan](docs/plans/performance-audit-and-roadmap.zh.md).
- **Windows-only release flow.** The updater checks Gitee first, falls back
  to GitHub, and verifies each installer against its SHA-256 sidecar; there
  is no update-source or channel selector, and no tag-triggered release
  automation ([releasing.md](docs/dev/releasing.md)).
- **Interface polish.** The window bar is one line with the tabs in it, the
  interface scales by Interface Scale alone, and the Primer built-in theme
  joined Default.
- **AI paper agent, writing rules for ten languages, memory, and the live
  evaluation harness** carried over and hardened from upstream's work.

## Ideas for later

Nothing is promised here; these are directions worth taking if the need
shows up.

- **Windows shell integration**: recalling a document's window position per
  file, and a jumplist of recent documents.
- **Deeper project tools**: the AI's file tools reading a folder's outline
  and backlinks the way the sidebar does.
- **Theme format v2**: a reviewed manifest for shared themes, replacing the
  loose CSS import.

## Want to help?

Forks and pull requests are welcome — read
[CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) first. Issues
go to [kelongyan/Moxie](https://github.com/kelongyan/Moxie/issues).
