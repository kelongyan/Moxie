# Releasing

Moxie is maintained as a Windows desktop fork. Releases are built locally,
published to GitHub and Gitee, and installed by the in-app updater.

## Scope

- Only the Windows x64 NSIS installer is built and released.
- macOS, Linux, iOS and Android remain source-buildable but are not part of
  the release process.
- Work lands directly on `main`. Do not create release branches or pull
  requests for this fork.
- A release is built from a clean commit and a clean worktree.

## Commits and pushes

Ordinary fixes and features end with a local commit. Do not push, bump the
version, create a tag or publish a release unless the user explicitly asks
for it.

- **Push**: `git push origin main`, sending existing local commits only.
- **Build**: `pwsh scripts/build-windows.ps1 -CopyToDesktop`.
- **Release**: bump the version, build, tag, and publish both GitHub and
  Gitee releases.

Use a clear Conventional Commit prefix (`feat:`, `fix:`, `refactor:`,
`docs:`, `chore:`). Keep unrelated work out of the commit.

## Release notes

Each change adds a small English fragment under
[`docs/releases/next/`](../releases/next/README.md). Before a stable release,
assemble the fragments:

```powershell
node scripts/release-notes.mjs build X.Y.Z
```

Edit the resulting `docs/releases/X.Y.Z.md` into user-facing prose following
[`TEMPLATE.md`](../releases/TEMPLATE.md). The same file is used as the body
for both GitHub and Gitee releases.

If versions were skipped, combine every change since the last published
release. Pre-releases may publish without a release-notes file.

## Version files

Keep these files in agreement:

```text
package.json
package-lock.json (version and packages[""].version)
src-tauri/Cargo.toml
src-tauri/Cargo.lock
src-tauri/tauri.conf.json
```

Run `npm install --package-lock-only` after changing npm dependencies and
let Cargo update `Cargo.lock` after changing `Cargo.toml`; do not hand-edit
lockfile versions. `node scripts/check-versions.mjs --tag vX.Y.Z` verifies
all version fields.

## Windows build

```powershell
$env:RUSTUP_TOOLCHAIN='<installed-msvc-toolchain>'
pwsh scripts/build-windows.ps1 -CopyToDesktop
```

The script:

1. Clears `dist/` so stale chunks cannot enter the installer.
2. Runs `npm run tauri build` with `CARGO_BUILD_JOBS=4` by default
   (`MOXIE_CARGO_JOBS` overrides it).
3. Verifies the NSIS installer has an `MZ` PE header.
4. Computes SHA256 and writes `Moxie_X.Y.Z_x64-setup.exe.sha256`.
5. Removes older `*_x64-setup.exe` files unless `-KeepAll` is passed.
6. With `-CopyToDesktop`, copies the installer and sidecar to the Desktop.

Record the installer filename and SHA256 in the release report.

## Release steps

1. Bump all version files and assemble the release notes.
2. Run `npm run check`, `npm run check:native`, and
   `node scripts/check-versions.mjs --tag vX.Y.Z`.
3. Commit the version and notes changes on `main`.
4. Create a clean worktree at that commit under `.tmp/`, then build there
   with `pwsh scripts/build-windows.ps1 -CopyToDesktop`.
5. Create an annotated tag:

   ```powershell
   git tag -a vX.Y.Z -m "Moxie vX.Y.Z"
   ```

6. Push the commit and tag to GitHub:

   ```powershell
   git push origin main
   git push origin vX.Y.Z
   ```

7. Publish the GitHub Release with the installer and sidecar:

   ```powershell
   gh release create vX.Y.Z --repo kelongyan/Moxie `
     --title "Moxie vX.Y.Z" `
     --notes-file "docs/releases/X.Y.Z.md" `
     "Moxie_X.Y.Z_x64-setup.exe" `
     "Moxie_X.Y.Z_x64-setup.exe.sha256"
   ```

8. Mirror `main`, the tag, and the same release assets to Gitee:

   ```powershell
   pwsh scripts/sync-to-gitee.ps1 `
     -Tag vX.Y.Z `
     -Assets "src-tauri\target\release\bundle\nsis\Moxie_X.Y.Z_x64-setup.exe" `
     -NotesFile "docs/releases/X.Y.Z.md"
   ```

   The script reads the ignored local `.gitee-token`, creates or reuses the
   Gitee Release, uploads the exe and its `.sha256` sidecar, and never prints
   the token. Git pushes use the configured Gitee SSH key; the token is only
   used for API calls.

9. Verify both releases:

   ```powershell
   gh release view vX.Y.Z --repo kelongyan/Moxie --json tagName,isLatest,assets
   ```

   Check that both mirrors contain `Moxie_X.Y.Z_x64-setup.exe` and its
   `.sha256`, the hashes match the Desktop copy, and the installed build
   reports version `X.Y.Z` and can find the release through **Settings ›
   Privacy › Check for Updates**.

Both GitHub and Gitee releases are required. GitHub is the source repository;
Gitee is the default update mirror in the app.

## Update channels

The updater reads each mirror's public Releases API and chooses the highest
eligible semantic version. Gitee is tried first; GitHub is the automatic
fallback when Gitee fails or lags behind.

- **Stable** accepts stable releases only.
- **Beta** also accepts release candidates.
- A pre-release install can explicitly move back to the newest stable
  release.
- Update checks contact only public release metadata. Documents, settings,
  AI conversations and API keys are never sent.

The installer is downloaded to the system temp directory, streamed with
progress and cancellation, verified against the GitHub asset digest or the
Gitee `.sha256` sidecar, then launched. The app exits before Windows
continues installation.

## Release guard

`npm run check` runs `node scripts/updater-manifest.mjs check`. It verifies:

- no legacy Tauri updater configuration or dependencies;
- fixed Gitee and GitHub repository endpoints;
- Gitee remains the default update source;
- the Windows build and Gitee sync scripts are present;
- no tag-triggered multi-platform release workflow is active.

`node scripts/updater-manifest.mjs guard --assets-file <file> --version
vX.Y.Z` rejects `latest.json`, obsolete `moxie-latest.json` /
`moxie-beta.json` manifests, and releases missing the Windows installer or
its sidecar.

Never publish `latest.json`: old Levis installs poll that name and would
install Moxie over themselves. Releases are published from the local
scripts only; `.github/workflows/release.yml` is intentionally absent.
