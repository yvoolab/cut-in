#!/usr/bin/env node
/**
 * PreToolUse hook: block-secrets.mjs
 *
 * Reads the hook event JSON from stdin, scans every string field in the
 * tool input for secret patterns, and exits 2 (blocking) if one is found.
 * Exit 0 means "allow the write through".
 */

import { createInterface } from "readline";

const SECRET_PATTERNS = [
  { name: "Anthropic API key",     re: /sk-ant-[A-Za-z0-9_\-]{20,}/ },
  { name: "PEM private key",       re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "COACH_TOKEN credential", re: /COACH_TOKEN\s*=\s*\S{16,}/ },
];

function scanText(text) {
  if (typeof text !== "string") return null;
  for (const { name, re } of SECRET_PATTERNS) {
    if (re.test(text)) return name;
  }
  return null;
}

function collectStrings(value, results = []) {
  if (typeof value === "string") {
    results.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, results);
  } else if (value !== null && typeof value === "object") {
    for (const v of Object.values(value)) collectStrings(v, results);
  }
  return results;
}

async function main() {
  // Read all stdin
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const lines = [];
  for await (const line of rl) lines.push(line);
  const raw = lines.join("\n");

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    // Unparseable input — allow the write
    process.exit(0);
  }

  // The tool input lives at event.toolInput or event.tool_input
  const toolInput = event?.toolInput ?? event?.tool_input ?? event?.input ?? event ?? {};

  for (const text of collectStrings(toolInput)) {
    const hit = scanText(text);
    if (hit) {
      process.stderr.write(`[block-secrets] Blocked: detected ${hit} in write payload.\n`);
      process.exit(2);
    }
  }

  process.exit(0);
}

// ── Self-test ────────────────────────────────────────────────────────────────
if (process.argv.includes("--selftest")) {
  let passed = 0;
  let failed = 0;

  function assert(description, condition) {
    if (condition) {
      console.log(`  PASS  ${description}`);
      passed++;
    } else {
      console.error(`  FAIL  ${description}`);
      failed++;
    }
  }

  const fakeKey = "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890abcdef";
  const fakePem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA...";
  const fakeToken = "COACH_TOKEN=supersecretlongtoken1234567890";
  const normalCode = 'const greeting = "hello world";\nconsole.log(greeting);';
  const normalJson = JSON.stringify({ path: "src/main.ts", text: normalCode });

  assert("Anthropic key is flagged", scanText(fakeKey) !== null);
  assert("PEM private key is flagged", scanText(fakePem) !== null);
  assert("COACH_TOKEN credential is flagged", scanText(fakeToken) !== null);
  assert("Normal source code is allowed", scanText(normalCode) === null);
  assert("JSON with normal code has no strings flagged",
    collectStrings(JSON.parse(normalJson)).every(s => scanText(s) === null));

  console.log(`\nSelf-test: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => {
  // Never block a write due to an unexpected error in this script
  process.stderr.write(`[block-secrets] Internal error (allowing write): ${err.message}\n`);
  process.exit(0);
});
