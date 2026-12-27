import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { openProjectDocs } from "./project-docs";

async function project(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "docs-"));
  await fs.mkdir(path.join(root, "docs", "agents"), { recursive: true });
  await fs.mkdir(path.join(root, "references"), { recursive: true });
  await fs.writeFile(path.join(root, "AGENTS.md"), "Animation: docs/agents/animation.md\n");
  await fs.writeFile(path.join(root, "docs", "agents", "animation.md"), "Hold the windup.\n");
  await fs.writeFile(path.join(root, "references", "ids.txt"), Array.from({ length: 3_000 }, (_, i) => `smoke ${i}`).join("\n"));
  await fs.writeFile(path.join(root, "secret.txt"), "nope");
  return root;
}

test("a project without AGENTS.md has no docs", async () => {
  assert.equal(await openProjectDocs(await fs.mkdtemp(path.join(os.tmpdir(), "docs-"))), undefined);
});

test("AGENTS.md goes into the instructions and docs are read on demand", async () => {
  const docs = (await openProjectDocs(await project()))!;
  assert.match(docs.instructions, /Animation: docs\/agents\/animation\.md/);
  assert.doesNotMatch(docs.instructions, /Hold the windup/);
  assert.match(await docs.run({ action: "read", path: "docs/agents/animation.md" }), /Hold the windup/);
  assert.match(await docs.run({ action: "list" }), /references\/ids\.txt/);
});

test("large files are read in parts and searched with a cap", async () => {
  const docs = (await openProjectDocs(await project()))!;
  const first = await docs.run({ action: "read", path: "references/ids.txt" });
  assert.ok(first.length < 13_000);
  assert.match(first, /Continue with startLine/);
  assert.match(await docs.run({ action: "search", query: "SMOKE" }), /Stopped at 40/);
});

test("nothing outside the docs can be read", async () => {
  const root = await project();
  await fs.symlink(path.join(root, "secret.txt"), path.join(root, "docs", "link.txt"));
  const docs = (await openProjectDocs(root))!;
  for (const target of ["secret.txt", "docs/../secret.txt", "docs/link.txt", "/etc/passwd"]) {
    await assert.rejects(docs.run({ action: "read", path: target }), /Not a readable/);
  }
});
