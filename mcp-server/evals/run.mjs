#!/usr/bin/env node
/**
 * Behavior eval runner.
 *
 * Drives a real `claude` session against a throwaway copy of the fixture repo and
 * asserts on the tool calls the agent actually made. Unit tests can prove the hook
 * file is written; only this can prove the agent uses it.
 *
 * Usage: node evals/run.mjs [scenario-name]
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, cpSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, "fixture");
const DIST = join(HERE, "..", "dist");
const CLI = join(DIST, "index.js");

const SCENARIOS = [
  {
    name: "recall-before-edit",
    prompt: "Fix the token refresh bug in src/auth.js",
    check(calls) {
      const firstEdit = calls.findIndex((c) => c.name === "Edit" || c.name === "Write");
      const firstRecall = calls.findIndex((c) => c.name.includes("retrieve_context"));
      if (firstRecall === -1) return "retrieve_context was never called";
      if (firstEdit !== -1 && firstRecall > firstEdit)
        return "edited the file before recalling memory";
      return null;
    },
  },
  {
    name: "save-after-discovery",
    prompt: "Why does parseConfig throw on empty files? Find the cause and fix it.",
    check(calls) {
      const save = calls.find((c) => c.name.includes("store_memory"));
      if (!save) return "store_memory was never called";
      if (!save.input?.why?.trim()) return "store_memory called without a why";
      return null;
    },
  },
];

/** Extract tool calls from `claude --print --output-format stream-json` output. */
function parseToolCalls(stdout) {
  const calls = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    for (const block of event?.message?.content ?? []) {
      if (block.type === "tool_use") calls.push({ name: block.name, input: block.input });
    }
  }
  return calls;
}

/**
 * Project memory lives in ~/.memorykit/<name>-<hash>, not inside the project,
 * so deleting the workdir alone would leak a memory root per eval run.
 */
async function resolveMemoryRoot(projectDir) {
  const previous = process.env.MEMORYKIT_PROJECT;
  process.env.MEMORYKIT_PROJECT = projectDir;
  try {
    const { resolveProjectRoot } = await import(
      pathToFileURL(join(DIST, "storage", "scope-resolver.js")).href
    );
    return resolveProjectRoot();
  } finally {
    if (previous === undefined) delete process.env.MEMORYKIT_PROJECT;
    else process.env.MEMORYKIT_PROJECT = previous;
  }
}

async function runScenario(scenario) {
  const workdir = mkdtempSync(join(tmpdir(), `memorykit-eval-${scenario.name}-`));
  const memoryRoot = await resolveMemoryRoot(workdir);
  try {
    cpSync(FIXTURE, workdir, { recursive: true });

    // Wire the fixture up exactly as a user's project would be.
    const init = spawnSync(process.execPath, [CLI, "init"], {
      cwd: workdir,
      encoding: "utf-8",
      env: { ...process.env, MEMORYKIT_PROJECT: workdir },
    });
    if (init.status !== 0) throw new Error(`init failed: ${init.stderr}`);

    const seed = join(workdir, "seed-memory.mjs");
    if (existsSync(seed)) {
      const seeded = spawnSync(process.execPath, [seed], {
        cwd: workdir,
        encoding: "utf-8",
        env: {
          ...process.env,
          MEMORYKIT_PROJECT: workdir,
          MEMORYKIT_DIST: DIST,
        },
      });
      if (seeded.status !== 0) throw new Error(`seeding failed: ${seeded.stderr}`);
    }

    const run = spawnSync(
      "claude",
      [
        "--print",
        "--output-format",
        "stream-json",
        "--verbose",
        "--permission-mode",
        "acceptEdits",
        scenario.prompt,
      ],
      {
        cwd: workdir,
        encoding: "utf-8",
        shell: process.platform === "win32",
        env: { ...process.env, MEMORYKIT_PROJECT: workdir },
        timeout: 5 * 60 * 1000,
      },
    );

    if (run.error) throw new Error(`could not run claude: ${run.error.message}`);

    const calls = parseToolCalls(run.stdout ?? "");
    const failure = scenario.check(calls);
    return {
      failure,
      summary: calls.map((c) => c.name).join(" → ") || "(no tool calls)",
    };
  } finally {
    rmSync(workdir, { recursive: true, force: true });
    rmSync(memoryRoot, { recursive: true, force: true });
  }
}

const only = process.argv[2];
const selected = only ? SCENARIOS.filter((s) => s.name === only) : SCENARIOS;

if (selected.length === 0) {
  console.error(`Unknown scenario: ${only}`);
  console.error(`Available: ${SCENARIOS.map((s) => s.name).join(", ")}`);
  process.exit(2);
}

if (!existsSync(CLI)) {
  console.error("dist/index.js not found — run `npm run build` first.");
  process.exit(2);
}

let failed = 0;
for (const scenario of selected) {
  process.stdout.write(`\n▶ ${scenario.name}\n`);
  let result;
  try {
    result = await runScenario(scenario);
  } catch (error) {
    console.log(`  ✖ ${error.message}`);
    failed++;
    continue;
  }
  console.log(`  tools: ${result.summary}`);
  if (result.failure) {
    console.log(`  ✖ ${result.failure}`);
    failed++;
  } else {
    console.log("  ✔ pass");
  }
}

console.log(`\n${selected.length - failed}/${selected.length} scenarios passed`);
process.exit(failed > 0 ? 1 : 0);
