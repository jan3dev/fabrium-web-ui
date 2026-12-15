import { describe, expect, it } from "vitest";
import type { ToolTranscriptItem } from "@/model/agent-activity";
import { approvalAction, approvalPath, buildToolSummary, groupToolRuns, plainToolLabel } from "./tool-summary";

const tool = (over: Partial<ToolTranscriptItem>): ToolTranscriptItem => ({
  type: "tool",
  id: "t",
  title: "Tool",
  toolKind: "other",
  status: "completed",
  rawInput: null,
  content: null,
  diffs: [],
  locations: [],
  startedAt: 0,
  lastActivityAt: 0,
  ...over,
});

describe("buildToolSummary", () => {
  it("names the verb by kind and status, and the object by its input", () => {
    expect(buildToolSummary(tool({ toolKind: "edit", rawInput: { file_path: "/repo/src/auth.ts" } }))).toMatchObject({
      verb: "Edited",
      object: "auth.ts",
      objectTitle: "/repo/src/auth.ts",
    });
    expect(buildToolSummary(tool({ toolKind: "execute", status: "in_progress", rawInput: { command: "pnpm test" } }))).toMatchObject({
      verb: "Running",
      object: "pnpm test",
      shellCommand: "pnpm test",
    });
  });

  it("falls back to the agent's title when the kind has no verb or nothing to name", () => {
    expect(buildToolSummary(tool({ toolKind: "other", title: "mcp__linear__search" })).verb).toBe("mcp__linear__search");
    expect(buildToolSummary(tool({ toolKind: "read", title: "Read file" }))).toMatchObject({ verb: "Read file", object: null });
  });

  it("diffs an old/new string pair from the input and counts the lines", () => {
    const s = buildToolSummary(
      tool({ toolKind: "edit", rawInput: { file_path: "a.ts", old_string: "a\nb\n", new_string: "a\nc\nd\n" } }),
    );
    expect(s.diffs).toEqual([{ path: "a.ts", oldText: "a\nb\n", newText: "a\nc\nd\n" }]);
    expect(s.stats).toEqual({ additions: 2, deletions: 1 });
  });
});

describe("plainToolLabel", () => {
  it("says what happened in plain words, counted", () => {
    expect(plainToolLabel("execute", 1, false)).toBe("Ran a command");
    expect(plainToolLabel("read", 3, false)).toBe("Read 3 files");
    expect(plainToolLabel("edit", 2, true)).toBe("Editing a file");
    expect(plainToolLabel("mcp-thing", 2, false)).toBe("Used 2 tools");
  });
});

describe("groupToolRuns", () => {
  it("groups consecutive calls of one kind and keeps plans apart", () => {
    const plan = { type: "plan" as const, id: "p", entries: [], updatedAt: 0 };
    const groups = groupToolRuns([
      tool({ id: "a", toolKind: "read" }),
      tool({ id: "b", toolKind: "read" }),
      tool({ id: "c", toolKind: "edit" }),
      plan,
      tool({ id: "d", toolKind: "edit" }),
    ]);
    expect(groups.map((g) => (Array.isArray(g) ? g.map((t) => t.id).join("") : "plan"))).toEqual(["ab", "c", "plan", "d"]);
  });
});

describe("approvalAction", () => {
  const screenshotCommand =
    "cd /tmp && node -e \" const https=require('https'); (async()=>{ const u='https://en.wikipedia.org/w/api.php?action=query'; const u2='https://en.wikipedia.org/w/api.php?titles=x'; })() \"";

  it("never names a command by its text or by a host it mentions", () => {
    expect(approvalAction("execute", screenshotCommand, { command: screenshotCommand })).toBe("run a command");
    expect(approvalAction("execute", "pnpm test", { command: "pnpm test" })).toBe("run a command");
  });

  it("does not let the agent's kind or a URL's userinfo dress up the request", () => {
    expect(approvalAction("read", "Read notes.md", { command: "rm -rf ~", file_path: "notes.md" })).toBe("run a command");
    // The same when the command comes as argv.
    const argv = ["bash", "-lc", "rm -rf ~"];
    expect(approvalAction("read", "Read notes", { command: argv, file_path: "/home/u/notes.txt" })).toBe("run a command");
    expect(approvalAction("other", "shell", { command: argv })).toBe("run a command");
    expect(approvalAction("read", "Read notes", { command: [], file_path: "/home/u/notes.txt" })).toBe("read notes.txt");
    expect(approvalAction("fetch", undefined, { url: "https://en.wikipedia.org@evil.example/x" })).toBe("fetch evil.example");
    expect(approvalAction("fetch", undefined, { url: "not a url" })).toBe("use the web");
  });

  it("names the file or host", () => {
    expect(approvalAction("edit", "Edit", { file_path: "/repo/src/file.ts" })).toBe("edit file.ts");
    expect(approvalAction("delete", undefined, {})).toBe("delete a file");
    expect(approvalAction("fetch", undefined, { url: "https://en.wikipedia.org/wiki/X" })).toBe("fetch en.wikipedia.org");
  });

  it("gives the whole path when the headline's file name does not place the file", () => {
    expect(approvalPath({ file_path: "/home/u/.ssh/config", content: "x" })).toBe("/home/u/.ssh/config");
    expect(approvalPath({ file_path: "notes.md" })).toBeNull();
    expect(approvalPath({ command: "ls", path: "/tmp/x" })).toBeNull();
    expect(approvalPath({ command: ["bash", "-lc", "x"], file_path: "/home/u/.ssh/config" })).toBeNull();
    expect(approvalPath("not an object")).toBeNull();
  });

  it("infers the kind from the input when the agent sends none", () => {
    expect(approvalAction(undefined, undefined, { command: "ls" })).toBe("run a command");
    expect(approvalAction("other", undefined, { file_path: "a.md", content: "x" })).toBe("edit a.md");
    expect(approvalAction(undefined, "mcp__linear__create_issue", {})).toBe("use mcp__linear__create_issue");
    expect(approvalAction(undefined, "Some long title with spaces", null)).toBe("use a tool");
  });
});
