import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { openProjectDocs, parseProjectDocsEditInput } from "./project-docs";
import { withLocalOperations } from "./local-operations";
import { RunSession } from "./run-engine";
import { createStudioToolRunner } from "./studio-tools";
import type { ApprovalMode } from "../shared/policy";
import { PROJECT_DOC_WRITE_OPERATION } from "../shared/project-docs";
import { isRunEvent, type RunEvent } from "../shared/run-events";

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

const read = (root: string, file: string) => fs.readFile(path.join(root, file), "utf8");

test("a note is edited, added to and created, with a diff of what changed", async () => {
  const root = await project();
  const docs = (await openProjectDocs(root))!;
  const file = "docs/agents/animation.md";

  const edited = await docs.write({ action: "edit", path: file, oldText: "Hold the windup.", newText: "Hold the windup for 0.2 s." });
  assert.equal(edited.ok, true);
  assert.match(edited.document!.diff!, /^-Hold the windup\.\n\+Hold the windup for 0\.2 s\.$/);
  assert.equal(await read(root, file), "Hold the windup for 0.2 s.\n");

  await docs.write({ action: "append", path: file, content: "Recovery is short." });
  assert.equal(await read(root, file), "Hold the windup for 0.2 s.\nRecovery is short.\n");

  const created = await docs.write({ action: "create", path: "docs/systems/combat.md", content: "# Combat" });
  assert.equal(created.ok, true);
  assert.equal(created.document!.code, "# Combat");
  assert.equal(await read(root, "docs/systems/combat.md"), "# Combat\n");
  assert.match(await docs.run({ action: "list" }), /docs\/systems\/combat\.md/);
  // No temporary file is left behind.
  assert.deepEqual(await fs.readdir(path.join(root, "docs", "agents")), ["animation.md"]);
});

test("CRLF endings, a BOM and untouched bytes survive an edit and an append", async () => {
  const root = await project();
  await fs.writeFile(path.join(root, "docs", "windows.md"), "\uFEFFone\r\ntwo\r\nthree\r\n");
  const docs = (await openProjectDocs(root))!;
  await docs.write({ action: "edit", path: "docs/windows.md", oldText: "one\ntwo", newText: "one\n2" });
  await docs.write({ action: "append", path: "docs/windows.md", content: "four\nfive" });
  assert.equal(await read(root, "docs/windows.md"), "\uFEFFone\r\n2\r\nthree\r\nfour\r\nfive\r\n");
});

test("a change deep in a long document is diffed at its own line", async () => {
  const root = await project();
  const docs = (await openProjectDocs(root))!;
  const result = await docs.write({ action: "edit", path: "references/ids.txt", oldText: "smoke 2000\n", newText: "fire 2000\n" });
  assert.equal(result.document!.startLine, 1998);
  assert.equal(result.document!.addedLines, 1);
  assert.equal(result.document!.removedLines, 1);
});

test("a write that is ambiguous, stale or would overwrite changes nothing", async () => {
  const root = await project();
  await fs.writeFile(path.join(root, "docs", "twice.md"), "same\nsame\n");
  const docs = (await openProjectDocs(root))!;
  const refused = async (args: Record<string, unknown>, message: RegExp) => {
    const result = await docs.write(args);
    assert.equal(result.ok, false);
    assert.match(result.text, message);
  };
  await refused({ action: "edit", path: "docs/twice.md", oldText: "same", newText: "x" }, /more than once/);
  await refused({ action: "edit", path: "docs/twice.md", oldText: "gone", newText: "x" }, /not found/);
  await refused({ action: "create", path: "docs/twice.md", content: "x" }, /already exists/);
  await refused({ action: "append", path: "docs/missing.md", content: "x" }, /No such project document/);
  assert.equal(await read(root, "docs/twice.md"), "same\nsame\n");

  await fs.writeFile(path.join(root, "docs", "binary.txt"), Buffer.from([0x61, 0xff, 0x62]));
  await refused({ action: "append", path: "docs/binary.txt", content: "x" }, /not UTF-8/);
});

test("nothing outside the docs can be written, through a link or otherwise", async () => {
  const root = await project();
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "outside-"));
  await fs.symlink(path.join(root, "secret.txt"), path.join(root, "docs", "link.txt"));
  await fs.symlink(outside, path.join(root, "docs", "away"));
  await fs.symlink(path.join(outside, "new.md"), path.join(root, "docs", "dangling.md"));
  const docs = (await openProjectDocs(root))!;
  for (const target of [
    "secret.txt", "docs/../secret.txt", "docs/link.txt", "docs/away/new.md", "docs/away/deeper/new.md", "docs/dangling.md",
    "/etc/new.md", "src/notes.md", "docs/script.lua", "docs/a:b.md", "docs/con.md",
  ]) {
    for (const args of [{ action: "create", content: "x" }, { action: "append", content: "x" }]) {
      assert.equal((await docs.write({ ...args, path: target })).ok, false, `${args.action} ${target}`);
    }
  }
  assert.equal(await read(root, "secret.txt"), "nope");
  assert.deepEqual(await fs.readdir(outside), []);
});

test("writes to one file at the same time all land, and a stopped run writes nothing", async () => {
  const root = await project();
  const first = (await openProjectDocs(root))!;
  const second = (await openProjectDocs(root))!;
  const file = "docs/agents/animation.md";
  await Promise.all(Array.from({ length: 8 }, (_, i) => (i % 2 ? first : second).write({ action: "append", path: file, content: `line ${i}` })));
  assert.equal((await read(root, file)).match(/^line \d$/gm)?.length, 8);

  const stopped = new AbortController();
  stopped.abort();
  assert.equal((await first.write({ action: "append", path: file, content: "late" }, stopped.signal)).ok, false);
  assert.doesNotMatch(await read(root, file), /late/);
});

/** One run that makes `calls` through the engine, against a real project folder. */
async function runWith(approvalMode: ApprovalMode, calls: Array<Record<string, unknown>>) {
  const root = await project();
  const docs = (await openProjectDocs(root))!;
  const events: RunEvent[] = [];
  const asked: string[] = [];
  const results: string[] = [];
  const session: RunSession = new RunSession({
    caller: withLocalOperations(
      { callTool: async () => { throw new Error("a notes write must not reach the bridge"); } },
      new Map([[PROJECT_DOC_WRITE_OPERATION, (args, options) => docs.write(args, options.signal)]]),
    ),
    planner: {
      id: "test-planner",
      run: async (context) => {
        const run = createStudioToolRunner(context);
        for (const call of calls) {
          const parsed = parseProjectDocsEditInput(call);
          results.push((await run(parsed.operation, parsed.args)).text);
        }
        return "done";
      },
    },
    request: {
      runId: "run-1", projectId: "p", chatId: "c", prompt: "x", conversation: { messages: [], truncated: false },
      approvalMode, autoPlaytest: false, endpoint: "http://127.0.0.1:1", instanceId: "studio-1", provider: "chatgpt", model: null, effort: "medium",
    },
    emit: (event) => {
      events.push(event);
      if (event.type === "approval-requested") {
        asked.push(event.proposal.summary);
        session.resolveApproval(event.callId, "approved");
      }
    },
  });
  await session.execute();
  for (const event of events) assert.ok(isRunEvent(event), JSON.stringify(event));
  const changes = events.flatMap((event) => event.type === "change" ? [event.change] : []);
  return { root, asked, results, changes };
}

const noteCall = { action: "append", path: "docs/agents/animation.md", content: "Recovery is short." };
const indexCall = { action: "append", path: "AGENTS.md", content: "Combat: docs/combat.md" };

test("Read only refuses a notes write and leaves the file alone", async () => {
  const run = await runWith("Read only", [noteCall]);
  assert.equal(await read(run.root, noteCall.path), "Hold the windup.\n");
  assert.deepEqual(run.changes, []);
});

test("Ask first asks, and the change is recorded with its diff", async () => {
  const run = await runWith("Ask first", [noteCall]);
  assert.deepEqual(run.asked, ["write_project_doc · docs/agents/animation.md"]);
  assert.equal(run.changes[0].kind, "document");
  assert.equal(run.changes[0].target, noteCall.path);
  assert.match(run.changes[0].diff!, /\+Recovery is short\./);
  assert.equal(run.results[0], "Updated docs/agents/animation.md.");
});

test("Auto approve writes notes unasked but still asks about AGENTS.md", async () => {
  const run = await runWith("Auto approve", [noteCall, indexCall]);
  assert.deepEqual(run.asked, ["write_project_doc · AGENTS.md"]);
  assert.equal(run.changes.length, 2);
  assert.deepEqual((await runWith("Full auto", [indexCall])).asked, []);
});
