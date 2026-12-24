#!/usr/bin/env node
// Measures a built Moxie Windows binary in its real WebView2 through CDP.
//
// The binary MUST be built with an isolated identifier and data folder:
//   $env:TAURI_CONFIG = '{"identifier":"com.moxie.perfbench","app":{"appDirectoriesOverride":"F:\\moxie-work\\perf-scan\\native-profile"}}'
//   $env:CARGO_TARGET_DIR = "F:\\moxie-work\\perf-scan\\cargo-target"
//   cargo build --release --bin moxie --features tauri/custom-protocol
//
// Usage:
//   node scripts/perf-native.mjs --exe <moxie.exe> [--profile-dir <dir>] [--out <dir>] [--only cold,input,...]
//
// --profile-dir must equal appDirectoriesOverride in the binary's
// TAURI_CONFIG. Never run an installed Moxie or a default-identifier build
// here. Run on a quiet machine.

import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import {
  BASE_SETTINGS,
  coldDoc,
  mixedDoc,
  plainParagraphs,
} from "./perf-native-scenarios.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const exe = resolve(
  option("--exe", "F:/moxie-work/perf-scan/cargo-target/release/moxie.exe"),
);
const workDir = resolve(option("--work", "F:/moxie-work/perf-native"));
const profileDir = resolve(
  option("--profile-dir", "F:/moxie-work/perf-scan/native-profile"),
);
if (
  process.env.APPDATA &&
  profileDir.toLowerCase() ===
    resolve(process.env.APPDATA, "com.moxie.desktop").toLowerCase()
)
  throw new Error("refusing to use the real user data directory");
const dataDir = join(workDir, "docs");
mkdirSync(profileDir, { recursive: true });
mkdirSync(dataDir, { recursive: true });
const only = option("--only", "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const wanted = (name) => only.length === 0 || only.includes(name);
const PORT = Number(option("--port", "9377"));

function writeSettings(extra = {}) {
  writeFileSync(join(profileDir, "session.json"), "[]", "utf8");
  writeFileSync(
    join(profileDir, "settings.json"),
    JSON.stringify(
      { schemaVersion: 1, settings: { ...BASE_SETTINGS, ...extra } },
      null,
      2,
    ),
    "utf8",
  );
}

async function connect(port) {
  for (let i = 0; i < 160; i++) {
    let browser;
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      const pages = browser.contexts().flatMap((c) => c.pages());
      const page = pages.find((p) =>
        p.url().startsWith("http://tauri.localhost"),
      );
      if (page) return { browser, page };
      await browser.close().catch(() => {});
    } catch {
      await browser?.close().catch(() => {});
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no WebView2 page on port ${port}`);
}

async function launch(fileArgs = [], extraSettings = {}, tag = "run") {
  writeSettings(extraSettings);
  const trace = join(workDir, `trace-${tag}-${Date.now()}.json`);
  const env = {
    ...process.env,
    MOXIE_STARTUP_TRACE: trace,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
  };
  const proc = spawn(exe, fileArgs, {
    env,
    cwd: dataDir,
    stdio: ["ignore", "ignore", "pipe"],
  });
  const { browser, page } = await connect(PORT);
  await page.waitForSelector(".app-shell", { timeout: 30_000 });
  await page.waitForTimeout(3000);
  return { proc, browser, page, trace };
}

async function stop(inst) {
  const { proc, browser, page } = inst;
  await page
    .evaluate(async () => {
      try {
        const labels = await globalThis.__TAURI_INTERNALS__.invoke(
          "plugin:window|get_all_windows",
        );
        for (const label of labels)
          await globalThis.__TAURI_INTERNALS__.invoke("plugin:window|destroy", {
            label,
          });
      } catch {
        // optional
      }
    })
    .catch(() => {});
  await browser?.close().catch(() => {});
  await new Promise((resolveExit) => {
    if (proc.exitCode !== null) return resolveExit();
    const timer = setTimeout(resolveExit, 6000);
    proc.once("exit", () => {
      clearTimeout(timer);
      resolveExit();
    });
  });
  if (proc.exitCode === null) {
    try {
      execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } catch {
      // optional
    }
  }
  await new Promise((r) => setTimeout(r, 1200));
}

async function emitMenu(page, id) {
  await page.evaluate(async (event) => {
    await globalThis.__TAURI_INTERNALS__.invoke("plugin:event|emit_to", {
      target: { kind: "AnyLabel", label: "main" },
      event,
      payload: {},
    });
  }, `menu-${id}`);
}

async function installProbes(page) {
  await page.evaluate(() => {
    const w = globalThis;
    const lt = [];
    const evs = [];
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries())
          lt.push({ start: e.startTime, dur: e.duration });
      }).observe({ type: "longtask" });
      new PerformanceObserver((list) => {
        for (const e of list.getEntries())
          if (["keydown", "beforeinput", "input"].includes(e.name))
            evs.push({ name: e.name, dur: e.duration });
      }).observe({ type: "event", durationThreshold: 16 });
    } catch {
      // optional
    }
    w.__probes = {
      reset() {
        lt.length = 0;
        evs.length = 0;
      },
      read() {
        return { lt: [...lt], evs: [...evs] };
      },
    };
  });
}

async function placeCaretMiddle(page) {
  await page.evaluate(() => {
    const pm = globalThis.document.querySelector(
      '[data-active-tab="true"] .ProseMirror',
    );
    const ps = [...pm.querySelectorAll(":scope > p")].filter(
      (el) => !el.classList.contains("lazy-block"),
    );
    const target = ps[Math.floor(ps.length / 2)] || ps[0];
    target.scrollIntoView({ block: "center" });
    const range = globalThis.document.createRange();
    range.selectNodeContents(target);
    range.collapse(false);
    const sel = globalThis.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    pm.focus();
  });
  await page.waitForTimeout(300);
}

const report = { exe, startedAt: new Date().toISOString(), results: {} };

if (wanted("cold")) {
  const path = join(dataDir, "cold.md");
  writeFileSync(path, coldDoc(), "utf8");
  const runs = [];
  for (let r = 0; r < 2; r++) {
    const inst = await launch([path], {}, `cold${r}`);
    await inst.page.waitForSelector('[data-active-tab="true"] .ProseMirror');
    await inst.page.waitForTimeout(2500);
    const pageStats = await inst.page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      const paint = Object.fromEntries(
        performance
          .getEntriesByType("paint")
          .map((p) => [p.name, Math.round(p.startTime)]),
      );
      const res = performance.getEntriesByType("resource");
      const bytes = res.reduce((a, b) => a + (b.encodedBodySize || 0), 0);
      const named = (s) => res.some((x) => x.name.includes(s));
      return {
        loadEventEnd: Math.round(nav?.loadEventEnd ?? 0),
        ...paint,
        resources: res.length,
        resourceKB: Math.round(bytes / 1024),
        loadedDocSource: named("DocSourceEditor"),
        loadedSettings: named("SettingsPanel"),
      };
    });
    runs.push(pageStats);
    await stop(inst);
  }
  report.results.cold = runs;
  console.log("cold", JSON.stringify(runs));
}

if (wanted("input") || wanted("footnote")) {
  const specs = [];
  if (wanted("input")) {
    specs.push({ key: "mixed1000", text: mixedDoc(1000) });
    specs.push({ key: "mixed8000", text: mixedDoc(8000) });
  }
  if (wanted("footnote"))
    specs.push({ key: "footnote8000", text: mixedDoc(8000, 300) });
  report.results.typing = {};
  for (const spec of specs) {
    const path = join(dataDir, `${spec.key}.md`);
    writeFileSync(path, spec.text, "utf8");
    const inst = await launch([path], {}, spec.key);
    await inst.page.waitForSelector('[data-active-tab="true"] .ProseMirror', {
      timeout: 40_000,
    });
    await inst.page.waitForTimeout(3000);
    await installProbes(inst.page);
    await placeCaretMiddle(inst.page);
    await inst.page.evaluate(() => globalThis.__probes.reset());
    for (let i = 0; i < 50; i++) {
      await inst.page.keyboard.type("x");
      await inst.page.waitForTimeout(60);
    }
    await inst.page.waitForTimeout(1200);
    const probes = await inst.page.evaluate(() => globalThis.__probes.read());
    const lts = probes.lt.map((t) => Math.round(t.dur));
    report.results.typing[spec.key] = {
      longTasks: lts.length,
      longTaskTotalMs: lts.reduce((a, b) => a + b, 0),
      longTaskMaxMs: Math.max(0, ...lts),
      inputDurationsOver16: probes.evs
        .filter((e) => e.name === "input")
        .map((e) => Math.round(e.dur)),
    };
    console.log(spec.key, JSON.stringify(report.results.typing[spec.key]));
    await stop(inst);
  }
}

if (wanted("find")) {
  const path = join(dataDir, "find.md");
  writeFileSync(path, plainParagraphs(6000, "foo"), "utf8");
  const inst = await launch([path], {}, "find");
  await inst.page.waitForSelector('[data-active-tab="true"] .ProseMirror', {
    timeout: 40_000,
  });
  await inst.page.waitForTimeout(3000);
  await installProbes(inst.page);
  await emitMenu(inst.page, "replace");
  await inst.page.waitForSelector(".find-replace-text", { timeout: 15_000 });
  await inst.page.locator(".find-replace-input").first().fill("foo");
  await inst.page.waitForTimeout(1500);
  const countBefore = await inst.page
    .locator(".find-replace-count")
    .first()
    .innerText();
  await placeCaretMiddle(inst.page);
  await inst.page.evaluate(() => globalThis.__probes.reset());
  for (let i = 0; i < 15; i++) {
    await inst.page.keyboard.type("x");
    await inst.page.waitForTimeout(60);
  }
  await inst.page.waitForTimeout(1000);
  const live = await inst.page.evaluate(() => globalThis.__probes.read().lt);

  await inst.page.evaluate(() => globalThis.__probes.reset());
  const t0 = Date.now();
  await inst.page
    .locator(".find-replace-text")
    .nth(1)
    .click({ timeout: 120_000 });
  await inst.page.waitForTimeout(6000);
  const replaceProbes = await inst.page.evaluate(
    () => globalThis.__probes.read().lt,
  );
  const countAfter = await inst.page
    .locator(".find-replace-count")
    .first()
    .innerText()
    .catch(() => "?");
  const lts = (arr) => arr.map((t) => Math.round(t.dur));
  report.results.find = {
    matchCountBefore: countBefore,
    matchCountAfter: countAfter,
    typingLongTasksMs: lts(live),
    replaceLongTasksMs: lts(replaceProbes),
    replaceWallMs: Date.now() - t0,
  };
  console.log("find", JSON.stringify(report.results.find));
  await stop(inst);
}

if (wanted("split")) {
  const path = join(dataDir, "split.md");
  writeFileSync(path, plainParagraphs(6000), "utf8");
  const inst = await launch([path], {}, "split");
  await inst.page.waitForSelector('[data-active-tab="true"] .ProseMirror', {
    timeout: 40_000,
  });
  await inst.page.waitForTimeout(3000);
  await emitMenu(inst.page, "toggle-split-view");
  await inst.page.waitForSelector(".split-source .cm-content", {
    timeout: 30_000,
  });
  await inst.page.waitForTimeout(2500);
  await installProbes(inst.page);
  await inst.page.locator(".split-source .cm-content").click({
    position: { x: 40, y: 40 },
  });
  await inst.page.evaluate(() => globalThis.__probes.reset());
  await inst.page.keyboard.type("分屏源码打字测试一二三四", { delay: 55 });
  await inst.page.waitForTimeout(2500);
  const lts = (
    await inst.page.evaluate(() => globalThis.__probes.read().lt)
  ).map((t) => Math.round(t.dur));
  report.results.split = { longTasks: lts.length, longTaskMs: lts };
  console.log("split", JSON.stringify(report.results.split));
  await emitMenu(inst.page, "view-mode-default");
  await inst.page.waitForTimeout(1500);
  await stop(inst);
}

if (wanted("tabs")) {
  const inst = await launch([], {}, "tabs");
  await inst.page.waitForSelector(".ProseMirror", { timeout: 20_000 });
  await inst.page.waitForTimeout(1500);
  const paths = [];
  for (let i = 0; i < 20; i++) {
    const p = join(dataDir, `tab-${i}.md`);
    writeFileSync(p, plainParagraphs(80), "utf8");
    paths.push(p);
  }
  await inst.page.evaluate(async (p) => {
    await globalThis.__TAURI_INTERNALS__.invoke("plugin:event|emit_to", {
      target: { kind: "AnyLabel", label: "main" },
      event: "open-paths-as-tabs",
      payload: p,
    });
  }, paths);
  await inst.page.waitForTimeout(5000);
  report.results.tabs = await inst.page.evaluate(() => ({
    proseMirrors: globalThis.document.querySelectorAll(".ProseMirror").length,
    hiddenEditors: [
      ...globalThis.document.querySelectorAll("[data-tab-id]"),
    ].filter((el) => el.style.display === "none").length,
  }));
  console.log("tabs", JSON.stringify(report.results.tabs));
  await stop(inst);
}

if (wanted("ipc")) {
  const inst = await launch([], {}, "ipc");
  await inst.page.waitForSelector(".app-shell");
  await inst.page.waitForTimeout(1500);
  report.results.ipc = await inst.page.evaluate(async () => {
    const invoke = (cmd, args) =>
      globalThis.__TAURI_INTERNALS__.invoke(cmd, args);
    const turns = Array.from({ length: 500 }, (_, i) => ({
      kind: "User",
      text: `turn ${i} `.padEnd(1000, "文"),
    }));
    const makeEntry = () => ({
      id: "perf-history-test",
      docPath: null,
      title: "perf",
      updatedAt: Date.now(),
      createdAt: Date.now(),
      turns,
    });
    const times = [];
    let firstError = null;
    for (let i = 0; i < 10; i++) {
      const t0 = performance.now();
      try {
        await invoke("history_upsert", {
          kind: "chat",
          entry: JSON.stringify(makeEntry()),
        });
      } catch (err) {
        firstError ??= String(err);
      }
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const internals = globalThis.__TAURI_INTERNALS__;
    const seen = [];
    const handler = internals.transformCallback((e) =>
      seen.push(JSON.stringify(e.payload).length),
    );
    const eventId = await invoke("plugin:event|listen", {
      event: "history-changed",
      target: { kind: "WebviewWindow", label: "main" },
      handler,
    });
    await invoke("history_upsert", {
      kind: "chat",
      entry: JSON.stringify(makeEntry()),
    }).catch(() => null);
    await new Promise((r) => setTimeout(r, 500));
    await invoke("plugin:event|unlisten", {
      event: "history-changed",
      eventId,
    });
    return {
      medianMs: times[5],
      firstError,
      broadcastBytes: seen[0] ?? null,
    };
  });
  console.log("ipc", JSON.stringify(report.results.ipc));
  await stop(inst);
}

const outDir = option("--out", "");
if (outDir) {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    join(outDir, "results.json"),
    JSON.stringify(report, null, 2),
    "utf8",
  );
} else {
  console.log(JSON.stringify(report, null, 2));
}
