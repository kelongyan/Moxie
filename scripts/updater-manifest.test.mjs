import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  configProblems,
  forbiddenAssets,
  LEVIS_MANIFEST_NAME,
  OBSOLETE_MANIFESTS,
  releaseProblems,
} from "./updater-manifest.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const readRepo = (file) => readFileSync(join(root, file), "utf8");

describe("Windows release guard", () => {
  it("accepts this checkout's Gitee-primary updater wiring", () => {
    expect(configProblems(readRepo)).toEqual([]);
  });

  it("rejects the old Tauri updater configuration", () => {
    const conf = JSON.parse(readRepo("src-tauri/tauri.conf.json"));
    conf.plugins.updater = {
      endpoints: ["https://example.invalid/latest.json"],
    };
    const problems = configProblems((file) =>
      file.endsWith("tauri.conf.json") ? JSON.stringify(conf) : readRepo(file),
    );
    expect(problems.join("\n")).toMatch(/legacy Tauri updater/);
  });

  it("rejects old updater dependencies in npm and Cargo", () => {
    const pkg = JSON.parse(readRepo("package.json"));
    pkg.dependencies["@tauri-apps/plugin-updater"] = "1";
    const packageProblems = configProblems((file) =>
      file.endsWith("package.json") ? JSON.stringify(pkg) : readRepo(file),
    );
    expect(packageProblems.join("\n")).toMatch(/plugin-updater/);

    const cargoProblems = configProblems((file) =>
      file.endsWith("Cargo.toml")
        ? `${readRepo(file)}\ntauri-plugin-updater = "2"\n`
        : readRepo(file),
    );
    expect(cargoProblems.join("\n")).toMatch(/tauri-plugin-updater/);
  });

  it("keeps Gitee as the default and checks the fixed repositories", () => {
    const sourceProblems = configProblems((file) =>
      file.endsWith("update.rs")
        ? readRepo(file).replace("yankelong/Moxie", "other/Moxie")
        : readRepo(file),
    );
    expect(sourceProblems.join("\n")).toMatch(/Gitee Releases API/);

    const defaultProblems = configProblems((file) =>
      file.endsWith("useAppUpdate.ts")
        ? readRepo(file).replace(
            'source: UpdateSource = "gitee"',
            'source: UpdateSource = "github"',
          )
        : readRepo(file),
    );
    expect(defaultProblems.join("\n")).toMatch(/default update source/);
  });

  it("rejects a tag-triggered multi-platform release workflow", () => {
    const problems = configProblems((file) =>
      file.endsWith("release.yml")
        ? "on:\n  push:\n    tags:\n      - 'v*'\nsteps:\n  uses: tauri-apps/tauri-action@v1\n"
        : readRepo(file),
    );
    expect(problems.join("\n")).toMatch(/tag-pushed multi-platform/);
  });

  it("refuses Levis and obsolete updater manifests", () => {
    expect(
      forbiddenAssets([
        "Moxie_1.4.0_x64-setup.exe",
        "Moxie_1.4.0_x64-setup.exe.sha256",
      ]),
    ).toEqual([]);
    expect(
      forbiddenAssets([LEVIS_MANIFEST_NAME, ...OBSOLETE_MANIFESTS]),
    ).toEqual([
      "latest.json is on the release",
      "moxie-latest.json is on the release",
      "moxie-beta.json is on the release",
    ]);
  });

  it("requires the Windows installer and its sidecar for a release", () => {
    const exe = "Moxie_1.4.0_x64-setup.exe";
    expect(releaseProblems([exe, `${exe}.sha256`], "1.4.0")).toEqual([]);
    expect(releaseProblems([exe], "1.4.0")).toEqual([`missing ${exe}.sha256`]);
    expect(
      releaseProblems([exe, `${exe}.sha256`, "latest.json"], "1.4.0"),
    ).toEqual(["latest.json is on the release"]);
  });
});
