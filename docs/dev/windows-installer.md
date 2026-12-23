# The Windows installer

What ships on Windows, what the user is asked, and how to change any of it.
Every rule here is enforced by a file that is named, so this document can be
checked against reality.

## One artifact

Windows gets the NSIS `.exe` and nothing else. `bundle.targets` in
`src-tauri/tauri.windows.conf.json` says so, which means a local
`npm run tauri build` produces exactly what CI publishes.

The MSI target used to be built alongside it on stable tags. That is what
made upgrades ask to uninstall first: the two installers register themselves
in different places and neither recognises the other's copy, so a user who
took the `.msi` once could not be upgraded by an `.exe` afterwards. MSI also
refuses to build a pre-release version at all, so `-rc` tags were NSIS-only
regardless, and the in-app updater has always downloaded NSIS. One installer,
one upgrade path.

Anyone still running an MSI-installed copy is detected and offered the
uninstall (see _Upgrading_ below); that is the one case the extra page is
still worth showing.

## The pages, in order

Four, and only four. Agreed deliberately - shorter was on the table and the
install-location page was kept.

| #   | Page             | What it is for                                               |
| --- | ---------------- | ------------------------------------------------------------ |
| 1   | Welcome          | The branded sidebar. No decisions.                           |
| 2   | Install location | Defaults to `%LOCALAPPDATA%\Moxie`; changeable.              |
| 3   | Progress         | Advances to the finish page by itself when the copy is done. |
| 4   | Finish           | "Create a desktop shortcut" and "Run Moxie" checkboxes.      |

Pages that exist in the stock Tauri template and are deliberately **not**
shown:

- **License** - none is configured (`bundle.licenseFile` is unset).
- **Install mode** (per-user vs per-machine) - `installMode` is fixed to
  `currentUser`, so there is nothing to ask and no UAC prompt.
- **Start menu folder** - unset, so the shortcut goes straight into Programs.
- **Reinstall / uninstall-first** - see below.

The wording of all four is NSIS's own, which means it follows the operating
system's language, not the app's. Bundled (`nsis.languages`) are the ten
the app itself offers: English, Simplified and Traditional Chinese, Japanese,
Korean, Spanish, French, German, Russian and Portuguese (NSIS's Brazilian
`PortugueseBR`; NSIS falls back to it for any Portuguese system, as it does
to Spanish for every Spanish region).

## Upgrading

Installing over an existing copy asks nothing. The installer writes over the
old version in place, which is exactly what an in-app update does, so both
routes to a new version behave the same way.

Stock Tauri instead shows a page offering "uninstall before installing" or
"do not uninstall". That page is skipped for a same-version reinstall and for
an upgrade, and kept for:

- a **downgrade**, where being told the installed version is newer is the
  whole point, and
- a **WiX/MSI install**, which this installer cannot overwrite - it has to
  run the old uninstaller first, and needs the user's consent to do it.

## File associations

Moxie registers itself for `.md` and `.markdown` per user, under
`HKEY_CURRENT_USER`, like the rest of the install. Two files do it:

- `bundle.fileAssociations` in `src-tauri/tauri.windows.conf.json` - the
  template's own association. It creates the ProgID `Moxie.Markdown` and
  sets it as the extension's default value, keeping the previous value to
  put back on uninstall.
- `src-tauri/installer/hooks.nsh` (`installerHooks`) - everything that
  names Moxie in a value of its own, so that another installer taking the
  default leaves Moxie under **Open with** and in **Default apps**. It also
  points the ProgID's `DefaultIcon` at Moxie's Markdown file icon instead of
  the executable's application icon.
- `bundle.resources` in `src-tauri/tauri.windows.conf.json` - installs
  `src-tauri/icons/markdown.ico` beside `Moxie.exe` as `markdown.ico`, so
  Explorer can draw the Markdown document icon after Moxie is the default.

| Key under `HKCU\Software`                       | Value                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------ |
| `Classes\.md` (and `.markdown`)                 | default value `Moxie.Markdown` (the template)                                  |
| `Classes\.md\OpenWithProgids` (and `.markdown`) | `Moxie.Markdown`, empty (`REG_NONE`)                                           |
| `Classes\Moxie.Markdown`                        | description, `DefaultIcon` (`"$INSTDIR\markdown.ico",0`), `shell\open\command` |
| `Classes\Applications\Moxie.exe`                | `FriendlyAppName`, `shell\open\command`                                        |
| `Classes\Applications\Moxie.exe\SupportedTypes` | `.md`, `.markdown`                                                             |
| `Moxie\Capabilities`                            | `ApplicationName`, `ApplicationDescription`                                    |
| `Moxie\Capabilities\FileAssociations`           | `.md`, `.markdown` = `Moxie.Markdown`                                          |
| `RegisteredApplications`                        | `Moxie` = `Software\Moxie\Capabilities`                                        |

The ProgID was `Markdown` up to 1.1.0-rc.6. That is the name other editors
use too - MarkText's installer writes its own command into it - so
installing one of them took `.md` from Moxie entirely, "Open with"
included (#183). Upgrading leaves an old `Markdown` key in place, since a
default chosen in **Default apps** may still point at it; the uninstaller
removes it while it still opens this copy of Moxie.

The uninstaller removes all of the above except the file-association keys
themselves, which other apps share; an uninstall run for an upgrade
(`/UPDATE`) leaves them for the install that follows.

**Settings › General › Default Markdown editor** writes the same values
again (`src-tauri/src/commands/default_editor.rs`; a change to one needs the
other), using the installed `markdown.ico` for `DefaultIcon` and falling back
to the executable's icon in a development build where the resource is absent.
It then opens **Default apps** at Moxie
(`ms-settings:defaultapps?registeredAppUser=Moxie`). Windows does not let
an app make itself the default - the user's choice is a hashed `UserChoice`
only the Settings app writes - so the user picks Moxie there.

The Markdown document icon is separate from the application icon:
`icons/icon.ico` remains Moxie.exe's, the installer's and the uninstaller's
icon, while `icons/markdown.ico` is used only for associated `.md` and
`.markdown` files.

## The `textus` command

Moxie installs it itself on startup, and again from **Settings › General**
(`src-tauri/src/commands/cli.rs`): `bin\textus.cmd` beside `Moxie.exe`, and
that folder on the user's `PATH` (`HKCU\Environment`). The script sets
`MOXIE_CLI=1` and runs `"%~dp0..\Moxie.exe" %*` without `start`, so a
command's output and exit code reach the terminal; given paths or nothing,
the exe starts the window as a detached process and returns at once. A
release exe has no console of its own, so in command mode it attaches to
the terminal's (`AttachConsole`). See [cli.md](cli.md). The uninstaller removes both, unless the `PATH` is longer than NSIS'
strings, which would come back cut short.

## Changing things

**The artwork** - `src-tauri/installer/header.bmp` (150x57, top strip) and
`sidebar.bmp` (164x314, welcome and finish pages). Both are drawn by
`scripts/make-installer-art.py` from the app icon and the brand palette; edit
the script and re-run it rather than editing the bitmaps:

```sh
python3 scripts/make-installer-art.py
```

NSIS reads BMP and only BMP, at those exact sizes - anything else is
stretched to fit and looks it.

**The icons and page images** - `bundle.windows.nsis` in
`src-tauri/tauri.windows.conf.json`.

**The pages themselves** - `src-tauri/installer/installer.nsi`. This is
tauri-bundler's own template, vendored (from tauri-cli v2.12.4) because the
two changes above are to `Page` declarations and no config option reaches
them; `installerHooks` only reaches the four install/uninstall macros. It is
upstream **verbatim** apart from the blocks marked `; Moxie:`, so re-syncing
after a CLI upgrade is a diff against that tag's copy of
`crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi` plus re-applying
those blocks.

The template has to move with the CLI: the bundler's helper macros change
between versions, and a stale template fails `makensis` (1.0.4-rc.1 did,
after the CLI went from 2.11.4 to 2.12.3). CI does not build the installer,
so `npm run check` runs `scripts/check-nsis-template.mjs`, which fails when
the file's "Vendored from tauri-cli" line differs from `@tauri-apps/cli` in
`package-lock.json`. `scripts/sync-nsis-template.sh` then does the re-sync: a
three-way merge of upstream's changes between the two versions, keeping the
`; Moxie:` blocks and updating both version lines.

## Known rough edge

The publisher shown in Add/Remove Programs, and as the company in
`Moxie.exe`'s file properties, is `Moxie`, from `bundle.publisher` in
`tauri.conf.json`. Upstream left it unset, so it fell back to the bundle
identifier's company (`catvinci`); setting it moves the registry key the
installer remembers a custom install location under
(`Software\Moxie\Capabilities`, and the uninstall key
`Software\Microsoft\Windows\CurrentVersion\Uninstall\Moxie`), which the
in-app updater relies on, since it does not pass the folder. An install
made by an older build keeps its own key, so an upgrade may leave the
old one behind.
