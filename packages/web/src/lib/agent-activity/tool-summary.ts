// Derived from Buzz (Apache-2.0, © Block, Inc.): desktop/src/features/agents/ui/agentSessionToolSummary.ts. Modified.
// The one-line label of a tool call ("Edited auth.ts +4 -1") and the parts its
// detail view shows. Zooid sends ACP tool kinds, so the kind picks the verb;
// Buzz's per-tool-name classifier has nothing to match here.
import type { DiffBlock } from "@/events/zooid-events";
import { lineDiff } from "@/lib/line-diff";
import type { PlanTranscriptItem, ToolTranscriptItem, TranscriptItem } from "@/model/agent-activity";

export interface ToolSummary {
  verb: string;
  /** What the tool acted on: a file name, command, URL or query. */
  object: string | null;
  /** The full form of `object`, e.g. the whole path. */
  objectTitle: string | null;
  /** The command, for shell tools. */
  shellCommand: string | null;
  /** Diffs from the tool's output, else from an old/new string pair in its input. */
  diffs: DiffBlock[];
  stats: { additions: number; deletions: number } | null;
}

// [finished, running]
const VERBS: Record<string, [string, string]> = {
  read: ["Read", "Reading"],
  edit: ["Edited", "Editing"],
  delete: ["Deleted", "Deleting"],
  move: ["Moved", "Moving"],
  search: ["Searched", "Searching"],
  execute: ["Ran", "Running"],
  think: ["Thought", "Thinking"],
  fetch: ["Fetched", "Fetching"],
};

const PATCH_FIELDS = new Set(["diff", "old_string", "new_string", "content"]);

export function shortPath(p: string): string {
  return p.split("/").filter(Boolean).pop() ?? p;
}

const str = (v: unknown): string | null =>
  typeof v === "string" && v ? v : null;

function filePath(input: Record<string, unknown>): string | null {
  return str(input.file_path) ?? str(input.filepath) ?? str(input.path);
}

/** What the tool acted on, as [short, full]. */
function objectOf(item: ToolTranscriptItem): [string, string] | null {
  const input = item.rawInput ?? {};
  const fp = filePath(input);
  const pick = (v: string | null): [string, string] | null =>
    v ? [v, v] : null;
  switch (item.toolKind) {
    case "read":
    case "edit":
    case "delete":
    case "move":
      if (fp) return [shortPath(fp), fp];
      break;
    case "execute":
      if (str(input.command)) return pick(str(input.command));
      break;
    case "fetch":
      if (str(input.url)) return pick(str(input.url));
      break;
    case "search":
      if (str(input.query) ?? str(input.pattern))
        return pick(str(input.query) ?? str(input.pattern));
      break;
  }
  for (const [k, v] of Object.entries(input)) {
    if (!PATCH_FIELDS.has(k) && typeof v === "string" && v && v.length < 120)
      return [v, v];
  }
  const loc = item.locations[0]?.path;
  return loc ? [shortPath(loc), loc] : null;
}

function inputDiff(item: ToolTranscriptItem): DiffBlock | null {
  const input = item.rawInput;
  if (!input || typeof input.new_string !== "string") return null;
  return {
    path: filePath(input) ?? item.title,
    oldText: typeof input.old_string === "string" ? input.old_string : "",
    newText: input.new_string,
  };
}

export function isToolRunning(item: ToolTranscriptItem): boolean {
  return item.status === "pending" || item.status === "in_progress";
}

export function buildToolSummary(item: ToolTranscriptItem): ToolSummary {
  const verbs = VERBS[item.toolKind];
  const object = verbs ? objectOf(item) : null;
  const fromInput = item.diffs.length === 0 ? inputDiff(item) : null;
  const diffs = fromInput ? [fromInput] : item.diffs;
  let stats: ToolSummary["stats"] = null;
  for (const d of diffs) {
    stats ??= { additions: 0, deletions: 0 };
    for (const row of lineDiff(d.oldText, d.newText)) {
      if (row.type === "add") stats.additions++;
      else if (row.type === "del") stats.deletions++;
    }
  }
  return {
    // A kind without a verb, or nothing to name, falls back to the agent's own title.
    verb: verbs && object ? verbs[isToolRunning(item) ? 1 : 0] : item.title,
    object: object?.[0] ?? null,
    objectTitle: object?.[1] ?? null,
    shellCommand:
      item.toolKind === "execute" ? str(item.rawInput?.command) : null,
    diffs,
    stats,
  };
}

// Plain words for people who don't read tool calls (developer mode off).
// [one, several (# = count), running]
const PLAIN: Record<string, [string, string, string]> = {
  execute: ["Ran a command", "Ran # commands", "Running a command"],
  read: ["Read a file", "Read # files", "Reading a file"],
  edit: ["Edited a file", "Edited # files", "Editing a file"],
  delete: ["Deleted a file", "Deleted # files", "Deleting a file"],
  move: ["Moved a file", "Moved # files", "Moving a file"],
  search: ["Searched files", "Searched files # times", "Searching files"],
  fetch: ["Browsed the web", "Browsed the web # times", "Browsing the web"],
  think: ["Thought it over", "Thought it over", "Thinking"],
  other: ["Used a tool", "Used # tools", "Using a tool"],
};

/** "Read 3 files", "Running a command". */
export function plainToolLabel(toolKind: string, count: number, running: boolean): string {
  const [one, several, now] = PLAIN[toolKind] ?? PLAIN.other!;
  if (running) return now;
  return count === 1 ? one : several.replace("#", String(count));
}

/** Consecutive tool calls of one kind, as one group; plans stay on their own. */
export function groupToolRuns(
  items: readonly TranscriptItem[],
): (ToolTranscriptItem[] | PlanTranscriptItem)[] {
  const out: (ToolTranscriptItem[] | PlanTranscriptItem)[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (item.type === "plan") out.push(item);
    else if (Array.isArray(last) && last[0]!.toolKind === item.toolKind) last.push(item);
    else out.push([item]);
  }
  return out;
}

/** The host a URL really goes to: `https://good.example@evil.example/` is evil.example. */
function hostOf(url: string | null): string | undefined {
  try {
    return (url && new URL(url).hostname) || undefined;
  } catch {
    return undefined;
  }
}

/** A command as one line, or as argv: Codex sends `["bash", "-lc", "…"]`. */
const hasCommand = (i: Record<string, unknown>): boolean =>
  !!str(i.command) || (Array.isArray(i.command) && i.command.length > 0);

const record = (input: unknown): Record<string, unknown> =>
  input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};

/**
 * The whole path of the file an approval acts on, when the headline's last part
 * alone does not place it: "edit config" could be the project's or ~/.ssh/config.
 */
export function approvalPath(input: unknown): string | null {
  const i = record(input);
  const fp = hasCommand(i) ? null : filePath(i);
  return fp && fp !== shortPath(fp) ? fp : null;
}

/**
 * What an approval asks to do, in plain words, for "Meow wants to …": "run a
 * command", "edit auth.ts", "fetch en.wikipedia.org". Never the raw input; the
 * card shows that separately.
 * The headline is what a person approves on, so it must not say less than the
 * input does: an input with a command is a command whatever kind the agent
 * claims, and a command's headline names no host, because nothing here can tell
 * what a shell line really contacts.
 */
export function approvalAction(toolKind: string | undefined, title: string | undefined, input: unknown): string {
  const i = record(input);
  const fp = filePath(i);
  const kind = hasCommand(i)
    ? "execute"
    : toolKind && toolKind !== "other"
      ? toolKind
      : str(i.url)
          ? "fetch"
          : fp
            ? typeof i.new_string === "string" || typeof i.content === "string"
              ? "edit"
              : "read"
            : (str(i.query) ?? str(i.pattern))
              ? "search"
              : "other";
  switch (kind) {
    case "execute":
      return "run a command";
    case "read":
    case "edit":
    case "delete":
    case "move":
      return `${kind} ${fp ? shortPath(fp) : "a file"}`;
    case "fetch": {
      const host = hostOf(str(i.url));
      return host ? `fetch ${host}` : "use the web";
    }
    case "search":
      return "search files";
    default:
      // A tool name such as "mcp__linear__create_issue" says more than "a tool".
      return title && title.length <= 40 && !/\s/.test(title) ? `use ${title}` : "use a tool";
  }
}
