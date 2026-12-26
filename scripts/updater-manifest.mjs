#!/usr/bin/env node
// Release guard for Moxie's Windows direct-download updater.
//
// Moxie now follows the Torder model: the app reads the public Gitee/GitHub
// Releases APIs, downloads the NSIS installer, verifies its SHA-256 hash and
// runs it. The old Tauri updater and its manifests must not come back.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** What Levis's updater reads. Never put this file on a Moxie release. */
export const LEVIS_MANIFEST_NAME = "latest.json";
/** Manifests from the old Tauri updater, which this fork no longer uses. */
export const OBSOLETE_MANIFESTS = ["moxie-latest.json", "moxie-beta.json"];

const GITEE_RELEASES =
  "https://gitee.com/api/v5/repos/yankelong/Moxie/releases?per_page=100";
const GITHUB_RELEASES =
  "https://api.github.com/repos/kelongyan/Moxie/releases?per_page=100";
const ownRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function readRequired(readFile, file, problems) {
  try {
    return readFile(file);
  } catch {
    problems.push(`${file}: file is missing`);
    return "";
  }
}

/** Problems with the Windows updater and release wiring in a checkout. */
export function configProblems(readFile) {
  const problems = [];

  const confText = readRequired(
    readFile,
    "src-tauri/tauri.conf.json",
    problems,
  );
  if (confText) {
    try {
      const conf = JSON.parse(confText);
      if (conf.plugins?.updater)
        problems.push(
          "tauri.conf.json: the legacy Tauri updater is configured",
        );
    } catch {
      problems.push("tauri.conf.json: invalid JSON");
    }
  }

  const packageText = readRequired(readFile, "package.json", problems);
  if (packageText) {
    try {
      const pkg = JSON.parse(packageText);
      for (const name of [
        "@tauri-apps/plugin-updater",
        "@tauri-apps/plugin-process",
      ]) {
        if (pkg.dependencies?.[name] || pkg.devDependencies?.[name])
          problems.push(`package.json: remove legacy dependency ${name}`);
      }
    } catch {
      problems.push("package.json: invalid JSON");
    }
  }

  const cargo = readRequired(readFile, "src-tauri/Cargo.toml", problems);
  for (const name of ["tauri-plugin-updater", "tauri-plugin-process"]) {
    if (new RegExp(`^\\s*${name}\\s*=`, "m").test(cargo))
      problems.push(`src-tauri/Cargo.toml: remove legacy dependency ${name}`);
  }

  const updateRs = readRequired(
    readFile,
    "src-tauri/src/commands/update.rs",
    problems,
  );
  if (updateRs && !updateRs.includes(GITEE_RELEASES))
    problems.push(
      "update.rs: the Gitee Releases API must point at yankelong/Moxie",
    );
  if (updateRs && !updateRs.includes(GITHUB_RELEASES))
    problems.push(
      "update.rs: the GitHub Releases API must point at kelongyan/Moxie",
    );

  const updater = readRequired(readFile, "src/app/useAppUpdate.ts", problems);
  // The hook checks stable from Gitee in its body now: the parameters that
  // let a caller vary them left with the update UI.
  if (updater && !/source:\s*"gitee"/.test(updater))
    problems.push("useAppUpdate.ts: the update check must come from Gitee");
  if (updater && !/checkChannel\("stable"/.test(updater))
    problems.push(
      "useAppUpdate.ts: the update check must ask the stable channel",
    );

  const buildScript = readRequired(
    readFile,
    "scripts/build-windows.ps1",
    problems,
  );
  if (buildScript && !buildScript.includes("npm run tauri build"))
    problems.push("scripts/build-windows.ps1: must build the Windows app");
  const giteeScript = readRequired(
    readFile,
    "scripts/sync-to-gitee.ps1",
    problems,
  );
  if (giteeScript && !giteeScript.includes("yankelong/Moxie"))
    problems.push("scripts/sync-to-gitee.ps1: must target yankelong/Moxie");
  if (giteeScript && !giteeScript.includes("refs/heads/main:refs/heads/main"))
    problems.push("scripts/sync-to-gitee.ps1: must sync main");

  // The old workflow published on every version tag and built five
  // platforms. Local scripts are now the only release path.
  try {
    const workflow = readFile(".github/workflows/release.yml");
    if (
      /tauri-apps\/tauri-action/.test(workflow) ||
      /push:\s*\n\s+tags:/m.test(workflow)
    )
      problems.push(
        "release.yml: tag-pushed multi-platform releases must stay disabled",
      );
  } catch {
    // No release workflow is the expected state.
  }

  return problems;
}

/** Release assets that must never be uploaded to either mirror. */
export function forbiddenAssets(names) {
  const blocked = new Set([LEVIS_MANIFEST_NAME, ...OBSOLETE_MANIFESTS]);
  const problems = [];
  for (const name of names.map((value) => value.trim()).filter(Boolean)) {
    if (blocked.has(name)) problems.push(`${name} is on the release`);
  }
  return problems;
}

/** Check a Windows release has exactly the installer and its SHA-256 sidecar. */
export function releaseProblems(names, version) {
  const assets = new Set(names.map((name) => name.trim()).filter(Boolean));
  const exe = `Moxie_${version}_x64-setup.exe`;
  const problems = forbiddenAssets([...assets]);
  if (!assets.has(exe)) problems.push(`missing ${exe}`);
  if (!assets.has(`${exe}.sha256`)) problems.push(`missing ${exe}.sha256`);
  return problems;
}

function fail(lines) {
  for (const line of lines) console.error(`::error::${line}`);
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  const option = (name) => {
    const at = args.indexOf(name);
    if (at < 0) return undefined;
    if (!args[at + 1]) fail([`${name} needs a value`]);
    return args[at + 1];
  };

  if (command === "check") {
    const root = option("--root") ?? ownRoot;
    const problems = configProblems((file) =>
      readFileSync(join(root, file), "utf8"),
    );
    if (problems.length > 0) fail(problems);
  } else if (command === "guard") {
    const assetsFile = option("--assets-file");
    if (!assetsFile) fail(["--assets-file is required"]);
    const names = readFileSync(assetsFile, "utf8").split(/\r?\n/);
    const version = option("--version");
    const problems = version
      ? releaseProblems(names, version)
      : forbiddenAssets(names);
    if (problems.length > 0)
      fail([
        ...problems,
        `${LEVIS_MANIFEST_NAME} belongs to old Levis installs; Moxie releases carry only the Windows installer and its .sha256 sidecar.`,
      ]);
  } else {
    fail([`unknown command ${command ?? "(none)"}: check or guard`]);
  }
}
