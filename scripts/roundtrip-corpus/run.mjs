#!/usr/bin/env node
// Runs the save round trip on the fetched corpus, one vitest process per
// shard, and prints what failed, by kind.
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const reportDir = join(root, ".cache/roundtrip-corpus/report");
const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const shards = Number(
  arg("shards", Math.max(1, Math.floor(availableParallelism() / 2))),
);
const rounds = arg("rounds", "1");
if (!Number.isInteger(shards) || shards < 1) {
  throw new Error("--shards must be a positive integer");
}

if (!existsSync(join(root, ".cache/roundtrip-corpus/manifest.json")))
  console.warn(
    "No corpus yet - run node scripts/roundtrip-corpus/fetch.mjs. Checking this repository's docs only.",
  );

const runShard = (shard) =>
  new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve({ shard, ...result });
    };
    const child = spawn(
      process.execPath,
      [
        join(root, "node_modules/vitest/vitest.mjs"),
        "run",
        "src/document-view/save-roundtrip-corpus.test.ts",
        "--reporter=dot",
      ],
      {
        cwd: root,
        stdio: ["ignore", "ignore", "inherit"],
        env: {
          ...process.env,
          ROUNDTRIP_CORPUS: "1",
          ROUNDTRIP_SHARD: `${shard}/${shards}`,
          ROUNDTRIP_ROUNDS: rounds,
        },
      },
    );
    child.on("error", (error) =>
      finish({ code: null, signal: null, error: error.message }),
    );
    child.on("exit", (code, signal) => finish({ code, signal }));
  });

const started = Date.now();
const shardResults = await Promise.all(
  Array.from({ length: shards }, (_, i) => runShard(i + 1)),
);

const reports = {};
const shardIssues = [];
for (let shard = 1; shard <= shards; shard++) {
  const result = shardResults[shard - 1];
  const path = join(reportDir, `shard-${shard}-of-${shards}.json`);
  // A shard that crashed left an older run's report, or none.
  const fresh = existsSync(path) && statSync(path).mtimeMs >= started;
  if (result.error) {
    shardIssues.push(`shard ${shard}: could not start (${result.error})`);
  } else if (result.signal) {
    shardIssues.push(`shard ${shard}: exited on signal ${result.signal}`);
  } else if (result.code !== 0) {
    shardIssues.push(`shard ${shard}: exited with code ${result.code}`);
  }
  if (!fresh) {
    shardIssues.push(`shard ${shard}: wrote no fresh report`);
    continue;
  }
  try {
    Object.assign(reports, JSON.parse(readFileSync(path, "utf8")));
  } catch (error) {
    shardIssues.push(`shard ${shard}: unreadable report (${error.message})`);
  }
}

const failures = {};
const known = [];
const edits = {};
const serializeOnly = {};
let unpaired = 0;
let unkept = 0;
let neighbours = 0;
let blocks = 0;
for (const [id, report] of Object.entries(reports)) {
  for (const failure of report.failures)
    (failures[failure.kind] ??= []).push({ id, ...failure });
  for (const failure of report.known ?? []) known.push({ id, ...failure });
  for (const [kind, count] of Object.entries(report.edits))
    edits[kind] = (edits[kind] ?? 0) + count;
  for (const [kind, count] of Object.entries(report.serializeOnly))
    serializeOnly[kind] = (serializeOnly[kind] ?? 0) + count;
  if (report.unpaired) unpaired++;
  unkept += report.unkept.length;
  neighbours += report.neighboursSerialized;
  blocks += report.blocks;
}

const files = Object.keys(reports).length;
console.log(
  `\n${files} files, ${Object.values(edits).reduce((a, b) => a + b, 0)} edits in ${Math.round((Date.now() - started) / 1000)} s`,
);
console.log("Edits made:", edits);
console.log(`Files whose blocks didn't pair on opening: ${unpaired}`);
console.log(`Blocks changed on load (serialized on every save): ${unkept}`);
console.log(`Kept neighbours serialized by the join check: ${neighbours}`);
console.log("\nFailures:");
for (const [kind, list] of Object.entries(failures)) {
  console.log(`  ${kind}: ${list.length}`);
  for (const failure of list.slice(0, 5))
    console.log(
      `    ${failure.id} [${failure.edit} seed ${failure.seed}] ${failure.detail.slice(0, 300)}`,
    );
}
if (!Object.keys(failures).length) console.log("  none");
if (shardIssues.length) {
  console.log("\nShard failures:");
  for (const issue of shardIssues) console.log(`  ${issue}`);
}
console.log(
  `\nKnown, each a case docs/dev/markdown-roundtrip.md explains: ${known.length}`,
);
for (const failure of known)
  console.log(`  ${failure.id} [${failure.edit} seed ${failure.seed}]`);
const differing = Object.values(serializeOnly).reduce((a, b) => a + b, 0);
console.log(
  `\nSerialize-only differences, for information: ${differing} of ${blocks} blocks`,
);
for (const [kind, count] of Object.entries(serializeOnly).sort(
  (a, b) => b[1] - a[1],
))
  console.log(`  ${kind}: ${count}`);

writeFileSync(
  join(reportDir, "summary.json"),
  JSON.stringify(
    {
      files,
      edits,
      unpaired,
      unkept,
      neighbours,
      blocks,
      failures,
      known,
      serializeOnly,
      shardIssues,
    },
    null,
    2,
  ),
);
process.exitCode = Object.keys(failures).length || shardIssues.length ? 1 : 0;
