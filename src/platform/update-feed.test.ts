import { describe, expect, it } from "vitest";
import {
  checkRelease,
  compareVersions,
  isSafeReleaseUrl,
  parseRelease,
  sanitizeReleaseNotes,
  selectLatestRelease,
  type ReleaseRecord,
} from "./update-feed";

const release = (
  tag: string,
  options: Partial<ReleaseRecord> = {},
): ReleaseRecord => ({
  tag_name: tag,
  body: `# Moxie ${tag}\n\n### Improved\n\n- Better writing.\n\n## 安装包与校验信息\n\n| File | SHA256 |\n| --- | --- |\n| setup.exe | abc |`,
  assets: [
    {
      name: `Moxie_${tag.replace(/^v/, "")}_x64-setup.exe`,
      browser_download_url: `https://github.com/kelongyan/Moxie/releases/download/${tag}/Moxie_${tag.replace(/^v/, "")}_x64-setup.exe`,
      digest: `sha256:${"a".repeat(64)}`,
    },
  ],
  ...options,
});

describe("update feed", () => {
  it("compares semver including prereleases and ignores build metadata", () => {
    expect(compareVersions("1.3.0", "1.2.9")).toBeGreaterThan(0);
    expect(compareVersions("1.3.0-rc.2", "1.3.0-rc.10")).toBeLessThan(0);
    expect(compareVersions("1.3.0", "1.3.0-rc.10")).toBeGreaterThan(0);
    expect(compareVersions("v1.3.0+mac", "1.3.0")).toBe(0);
    expect(() => compareVersions("latest", "1.3.0")).toThrow(/not a version/);
  });

  it("picks the highest stable release from an unsorted Gitee list", () => {
    const list = [
      release("v1.3.2"),
      release("v1.3.10"),
      release("v1.4.0-beta.1", { prerelease: true }),
      release("v1.3.9"),
    ];
    expect(selectLatestRelease(list, "stable", "1.3.2")?.tag_name).toBe(
      "v1.3.10",
    );
    expect(selectLatestRelease(list, "beta", "1.3.2")?.tag_name).toBe(
      "v1.4.0-beta.1",
    );
  });

  it("does not offer an older release unless explicitly going back to stable", () => {
    const list = [
      release("v1.3.12"),
      release("v1.4.0-rc.1", { prerelease: true }),
    ];
    expect(selectLatestRelease(list, "stable", "1.4.0-rc.1")).toBeNull();
    expect(
      selectLatestRelease(list, "stable", "1.4.0-rc.1", true)?.tag_name,
    ).toBe("v1.3.12");
    expect(selectLatestRelease(list, "stable", "1.3.12", true)).toBeNull();
  });

  it("skips drafts, non-Windows releases and unsafe download URLs", () => {
    const list = [
      release("v9.0.0", { draft: true }),
      release("v9.0.0", {
        assets: [
          {
            name: "Moxie_9.0.0_x64-setup.exe",
            browser_download_url: "http://gitee.com/yankelong/Moxie/setup.exe",
          },
        ],
      }),
      release("v8.0.0", {
        assets: [
          {
            name: "notes.txt",
            browser_download_url: "https://gitee.com/yankelong/Moxie/notes.txt",
          },
        ],
      }),
    ];
    expect(selectLatestRelease(list, "stable", "1.0.0")).toBeNull();
  });

  it("skips a release whose installer belongs to the other mirror", () => {
    const list = [
      release("v9.0.0"),
      release("v1.4.0", {
        assets: [
          {
            name: "Moxie_1.4.0_x64-setup.exe",
            browser_download_url:
              "https://gitee.com/yankelong/Moxie/releases/download/v1.4.0/Moxie_1.4.0_x64-setup.exe",
          },
        ],
      }),
    ];
    expect(checkRelease(list, "stable", "1.3.12", "gitee")?.latestVersion).toBe(
      "1.4.0",
    );
    expect(
      checkRelease(list, "stable", "1.3.12", "github")?.latestVersion,
    ).toBe("9.0.0");
  });

  it("rejects a release asset path outside the Moxie repository", () => {
    const wrongRepo = release("v1.4.0", {
      assets: [
        {
          name: "Moxie_1.4.0_x64-setup.exe",
          browser_download_url:
            "https://github.com/other/Moxie/releases/download/v1.4.0/Moxie_1.4.0_x64-setup.exe",
        },
      ],
    });
    expect(parseRelease(wrongRepo, "github")).toBeNull();
  });

  it("reads a GitHub digest and falls back to a Gitee sha256 sidecar", () => {
    const github = release("v1.4.0");
    expect(parseRelease(github, "github")).toMatchObject({
      version: "1.4.0",
      sha256: "a".repeat(64),
      notes: "### Improved\n\n- Better writing.",
    });
    const gitee = release("v1.4.0", {
      assets: [
        {
          name: "Moxie_1.4.0_x64-setup.exe",
          browser_download_url:
            "https://gitee.com/yankelong/Moxie/releases/download/v1.4.0/Moxie_1.4.0_x64-setup.exe",
        },
        {
          name: "Moxie_1.4.0_x64-setup.exe.sha256",
          browser_download_url:
            "https://gitee.com/yankelong/Moxie/releases/download/v1.4.0/Moxie_1.4.0_x64-setup.exe.sha256",
        },
      ],
    });
    expect(parseRelease(gitee, "gitee")).toMatchObject({
      sha256: null,
      sha256Url:
        "https://gitee.com/yankelong/Moxie/releases/download/v1.4.0/Moxie_1.4.0_x64-setup.exe.sha256",
    });
  });

  it("accepts only HTTPS release hosts and no credentials or odd ports", () => {
    expect(
      isSafeReleaseUrl("https://gitee.com/yankelong/Moxie/setup.exe"),
    ).toBe(true);
    expect(
      isSafeReleaseUrl(
        "https://foruda.gitee.com/attach_file/1/Moxie_1.4.0_x64-setup.exe",
      ),
    ).toBe(true);
    expect(
      isSafeReleaseUrl(
        "https://github.com/kelongyan/Moxie/releases/download/v1/setup.exe",
      ),
    ).toBe(true);
    for (const bad of [
      "http://gitee.com/yankelong/Moxie/setup.exe",
      "https://example.com/Moxie/setup.exe",
      "https://user:pass@gitee.com/yankelong/Moxie/setup.exe",
      "https://gitee.com:8443/yankelong/Moxie/setup.exe",
      "file:///C:/setup.exe",
    ])
      expect(isSafeReleaseUrl(bad), bad).toBe(false);
  });

  it("returns a UI result with update state and the selected source", () => {
    const gitee = release("v1.3.13", {
      assets: [
        {
          name: "Moxie_1.3.13_x64-setup.exe",
          browser_download_url:
            "https://gitee.com/yankelong/Moxie/releases/download/v1.3.13/Moxie_1.3.13_x64-setup.exe",
          digest: `sha256:${"b".repeat(64)}`,
        },
      ],
    });
    const result = checkRelease([gitee], "stable", "1.3.12", "gitee");
    expect(result).toMatchObject({
      hasUpdate: true,
      currentVersion: "1.3.12",
      latestVersion: "1.3.13",
      source: "gitee",
    });
  });

  it("sanitizes the repeated title and installer table", () => {
    expect(
      sanitizeReleaseNotes(
        "# Moxie v1.4.0\n\n---\n\n### Fixed\n\n- A bug.\n\n## 安装包与校验信息\n\n| File | SHA |",
      ),
    ).toBe("### Fixed\n\n- A bug.");
  });
});
