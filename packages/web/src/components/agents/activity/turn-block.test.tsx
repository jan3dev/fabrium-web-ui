import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { setDeveloperMode } from "@/hooks/use-developer-mode";
import type { AgentTurn, ToolTranscriptItem } from "@/model/agent-activity";
import { TurnBlock } from "./turn-block";

const tool = (over: Partial<ToolTranscriptItem>): ToolTranscriptItem => ({
  type: "tool",
  id: "tc1",
  title: "Edit auth.ts",
  toolKind: "edit",
  status: "completed",
  rawInput: { file_path: "/repo/auth.ts" },
  content: null,
  diffs: [],
  locations: [],
  startedAt: 0,
  lastActivityAt: 0,
  ...over,
});

const turn = (over: Partial<AgentTurn>): AgentTurn => ({
  id: "t1",
  sessionId: "s1",
  agent: { id: "@coder:h.example", kind: "agent", displayName: "Coder · Payments", avatarUrl: null },
  threadRootId: "$root",
  items: [tool({})],
  startedAt: 1_000,
  endedAt: 43_000,
  ...over,
});

afterEach(() => act(() => setDeveloperMode(false)));

describe("<TurnBlock />", () => {
  it("sums up an ended turn and starts collapsed", () => {
    render(<TurnBlock turn={turn({ items: [tool({ id: "a" }), tool({ id: "b", toolKind: "read" })] })} />);
    const block = screen.getByTestId("agent-turn");
    expect(block).toHaveTextContent("Coder · Payments used 2 tools");
    expect(block).toHaveTextContent("42s");
    expect(block).not.toHaveAttribute("open");
    expect(screen.queryByTestId("transcript-tool-item")).toBeNull();
  });

  it("is open while running and shows liveness", () => {
    render(<TurnBlock turn={turn({ endedAt: null, items: [tool({ status: "in_progress" })] })} />);
    expect(screen.getByTestId("agent-turn")).toHaveAttribute("open");
    expect(screen.getByTestId("agent-turn")).toHaveTextContent("is working · 1 tool");
    expect(screen.getByTestId("turn-liveness-indicator")).toBeInTheDocument();
    expect(screen.getByTestId("transcript-tool-group")).toHaveTextContent("Editing a file");
  });

  it("groups a run of one kind in plain words, the calls one click away", async () => {
    const user = userEvent.setup();
    const read = (id: string, path: string) => tool({ id, toolKind: "read", rawInput: { file_path: path } });
    render(
      <TurnBlock
        turn={turn({ endedAt: null, items: [read("a", "/repo/a.ts"), read("b", "/repo/b.ts"), read("c", "/repo/c.ts"), tool({ id: "d" })] })}
      />,
    );
    const groups = screen.getAllByTestId("transcript-tool-group");
    expect(groups.map((g) => g.textContent)).toEqual(["Read 3 files", "Edited a file"]);
    expect(screen.queryByText("a.ts")).toBeNull();
    await user.click(within(groups[0]!).getByText("Read 3 files"));
    expect(within(groups[0]!).getAllByTestId("transcript-tool-item")).toHaveLength(3);
    expect(within(groups[0]!).getByText("a.ts")).toBeInTheDocument();
  });

  it("lists every call by name in developer mode", () => {
    act(() => setDeveloperMode(true));
    render(<TurnBlock turn={turn({ endedAt: null, items: [tool({ status: "in_progress" })] })} />);
    expect(screen.queryByTestId("transcript-tool-group")).toBeNull();
    expect(screen.getByTestId("transcript-tool-item")).toHaveTextContent("Editing");
    expect(screen.getByTestId("transcript-tool-item")).toHaveTextContent("auth.ts");
  });

  it("collapses when the turn ends", () => {
    const { rerender } = render(<TurnBlock turn={turn({ endedAt: null })} />);
    expect(screen.getByTestId("agent-turn")).toHaveAttribute("open");
    rerender(<TurnBlock turn={turn({})} />);
    expect(screen.getByTestId("agent-turn")).not.toHaveAttribute("open");
  });

  it("expands a tool to the diff its update delivered", async () => {
    act(() => setDeveloperMode(true));
    const user = userEvent.setup();
    render(
      <TurnBlock
        turn={turn({
          endedAt: null,
          items: [tool({ diffs: [{ path: "/repo/auth.ts", oldText: "a\n", newText: "b\n" }] })],
        })}
      />,
    );
    const item = screen.getByTestId("transcript-tool-item");
    expect(item).toHaveTextContent("+1-1");
    await user.click(within(item).getByText("Edited"));
    expect(within(item).getByText("b")).toBeInTheDocument();
  });
});
