#!/usr/bin/env node
/**
 * AgentSpawn hook: session-context.mjs
 *
 * Prints to stdout (which becomes injected agent context):
 *   - current git branch and short status
 *   - last 5 lines of .kiro/hooks/last-test.log (if it exists)
 *
 * Kept under 30 lines of output. Never fails the session.
 */

import { execFileSync } from "child_process";
import { readFileSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const LOG  = join(ROOT, ".kiro", "hooks", "last-test.log");
const out  = [];

try {
  const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: ROOT, encoding: "utf8", timeout: 5000,
  }).trim();

  const status = execFileSync("git", ["status", "--short"], {
    cwd: ROOT, encoding: "utf8", timeout: 5000,
  }).trim();

  out.push(`## Repo context (session start)`);
  out.push(`Branch: ${branch}`);
  if (status) {
    out.push(`Uncommitted changes:`);
    // Cap to 20 lines so we stay well under 30 total
    const statusLines = status.split("\n").slice(0, 20);
    for (const l of statusLines) out.push(`  ${l}`);
  } else {
    out.push(`Working tree: clean`);
  }
} catch (err) {
  out.push(`## Repo context (session start)`);
  out.push(`(git unavailable: ${err.message})`);
}

try {
  if (existsSync(LOG)) {
    const lines = readFileSync(LOG, "utf8").trimEnd().split("\n");
    const tail  = lines.slice(-5);
    out.push(`Last test log (tail):`);
    for (const l of tail) out.push(`  ${l}`);
  }
} catch {
  // silently skip
}

// Enforce hard cap of 30 lines
process.stdout.write(out.slice(0, 30).join("\n") + "\n");
process.exit(0);
