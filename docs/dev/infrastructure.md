# Infrastructure

Everything outside this repository that keeps Moxie running: the other
repositories, the automation and the secrets the workflows use. If you're a
maintainer taking something over, start here. No secret values are in this
file - only what each one is for and how to replace it.

## Repositories

Moxie's own repository is [kelongyan/Moxie](https://github.com/kelongyan/Moxie):
the app, its issues and its GitHub releases. Gitee
([yankelong/Moxie](https://gitee.com/yankelong/Moxie)) mirrors `main`, tags
and the Windows release assets and is the default in-app update source.

The app is a fork of
[Textus](https://github.com/CatVinci-Studio/Textus) by CatVinci Studio; its
repositories are upstream's and not part of Moxie's release flow. The
in-app theme gallery reads upstream's
[textus-themes](https://github.com/CatVinci-Studio/textus-themes) issue #1.

## Automation

In this repository (`.github/workflows/`):

| Workflow          | Runs                                              | Does                                                                               |
| ----------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `ci.yml`          | every pull request, pushes to `main`              | `check`, `e2e`, `native` on three platforms, the iOS simulator build               |
| `ios-release.yml` | an `ios-vX.Y.Z` tag                               | builds the iOS app and uploads it to TestFlight ([ios-release.md](ios-release.md)) |
| `sync-models.yml` | Mondays 03:00 UTC                                 | refreshes the AI providers' model lists and opens a pull request if they changed   |
| `audit.yml`       | Mondays 04:00 UTC                                 | checks npm and Rust dependencies for advisories; opens an issue if it finds any    |

Desktop releases are built and published locally on Windows with
`scripts/build-windows.ps1` and `scripts/sync-to-gitee.ps1`; there is no
tag-triggered release workflow ([releasing.md](releasing.md)).

Dependabot (`.github/dependabot.yml`) opens one grouped pull request a week
for npm and Rust updates and one a month for GitHub Actions.

## Secrets

Stored in the repository's **release** environment (**Settings ›
Environments › release**), which only `v*` and `ios-v*` tags can run jobs
in. Losing or letting one expire stops a release, so each line says how to
replace it.

| Secret                                                     | Used by      | Where it comes from, and how to replace it                                                                                            |
| ---------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `TAURI_SIGNING_PRIVATE_KEY` and `…_PASSWORD`               | release (updater signatures) | Generated once with `tauri signer`. **Cannot be replaced**: installed apps only trust updates signed with it. Keep an offline backup. |
| `APPLE_API_ISSUER`, `APPLE_API_KEY_ID`, `APPLE_API_KEY_P8` | iOS release  | An App Store Connect API key (Admin). Doesn't expire; revoke and create a new one if it leaks.                                        |

## Routine checks

- Weekly: merge or close Dependabot's pull requests; read any issue the audit
  opened.
- Before each release: check the Gitee release's assets and checksum against
  the GitHub one ([releasing.md](releasing.md#release-steps)).
