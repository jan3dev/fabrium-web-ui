import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EventType } from "matrix-js-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  injectStateEvent,
  makeFakeClient,
  makeRoom,
  mkMatrixEvent,
} from "../../../test/factories";
import { MatrixClientPeg } from "../../client/peg";
import { ApprovalEventType, decodeApprovalRequest } from "../../events/approval";
import type { ApprovalView } from "@/model/agent-activity";
import type { ActorSummary } from "@/model/types";
import { setDeveloperMode } from "@/hooks/use-developer-mode";
import { ApprovalCard } from "./approval-card";

const me = "@me:h.example";
const roomId = "!r:h.example";

const agent: ActorSummary = { id: "@architect.acme:h.example", kind: "agent", displayName: "Coder · Payments", avatarUrl: null };

function approval(over: Partial<ApprovalView> = {}, content: Record<string, unknown> = {}): ApprovalView {
  const request = decodeApprovalRequest(
    mkMatrixEvent({
      roomId,
      sender: agent.id,
      type: ApprovalEventType.Request,
      content: { approval_id: "a1", session_id: "s1", tool_call_id: "tc1", ...content },
      eventId: "$req1",
    }),
  )!;
  return { request, resolution: null, expired: false, viewerIsAgent: false, ...over };
}

const card = (over?: Partial<ApprovalView>, content?: Record<string, unknown>) => (
  <ApprovalCard roomId={roomId} approval={approval(over, content)} agent={agent} />
);

function setup(opts: { canApprove?: boolean; sendEvent?: ReturnType<typeof vi.fn> } = {}) {
  const client = makeFakeClient({ userId: me });
  const room = makeRoom(roomId, {
    client,
    myUserId: me,
    powerLevels: { [me]: opts.canApprove === false ? 0 : 50 },
  });
  if (opts.canApprove === false) {
    injectStateEvent(
      room,
      mkMatrixEvent({
        roomId,
        sender: "@admin:h.example",
        type: EventType.RoomPowerLevels,
        stateKey: "",
        content: {
          users: { [me]: 0 },
          users_default: 0,
          events_default: 0,
          state_default: 50,
          events: { [ApprovalEventType.Response]: 50 },
        },
      }),
    );
  }
  (client as unknown as { getRoom: () => unknown }).getRoom = () => room;
  (client as unknown as { sendEvent: unknown }).sendEvent =
    opts.sendEvent ?? vi.fn().mockResolvedValue({ event_id: "$r1" });
  MatrixClientPeg.injectClientForTest(client);
  return { client, room };
}

afterEach(() => {
  MatrixClientPeg.reset();
  act(() => setDeveloperMode(false));
});

describe("<ApprovalCard />", () => {
  it("renders Allow + Cancel buttons when pending and the user can approve", () => {
    setup();
    render(card());
    expect(screen.getByRole("button", { name: /allow/i })).toBeEnabled();
    expect(screen.getByRole("button", { name: /cancel/i })).toBeEnabled();
  });

  it("hides buttons when the user lacks power to send approval_response", () => {
    setup({ canApprove: false });
    render(card());
    expect(screen.queryByRole("button", { name: /allow/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /cancel/i })).not.toBeInTheDocument();
    expect(screen.getByText(/insufficient permission/i)).toBeInTheDocument();
  });

  it("clicking Allow sends dev.zooid.approval_response and disables buttons during send", async () => {
    let resolveSend: () => void = () => {};
    const sendEvent = vi.fn().mockImplementation(
      () =>
        new Promise<{ event_id: string }>((res) => {
          resolveSend = () => res({ event_id: "$r1" });
        }),
    );
    setup({ sendEvent });
    render(card());
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /allow/i }));
    expect(screen.getByRole("button", { name: /allow/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /cancel/i })).toBeDisabled();
    resolveSend();
    await waitFor(() =>
      expect(sendEvent).toHaveBeenCalledWith(roomId, ApprovalEventType.Response, {
        approval_id: "a1",
        session_id: "s1",
        decision: "allow",
      }),
    );
  });

  it("shows who answered instead of buttons once resolved", () => {
    setup();
    render(card({ resolution: { decision: "allow", respondedBy: "@bob:h.example", respondedAt: Date.now() } }));
    expect(screen.getByText(/approved by/i)).toHaveTextContent(/bob/);
    expect(screen.queryByRole("button", { name: /allow/i })).not.toBeInTheDocument();
  });

  it("shows an expired approval as denied, without buttons", () => {
    setup();
    render(card({ expired: true }));
    expect(screen.getByTestId("approval-card")).toHaveAttribute("data-state", "expired");
    expect(screen.getByText(/expired/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /allow/i })).not.toBeInTheDocument();
  });

  it("hides the buttons from an agent viewer", () => {
    setup();
    render(card({ viewerIsAgent: true }));
    expect(screen.queryByRole("button", { name: /allow/i })).not.toBeInTheDocument();
    expect(screen.getByText(/only humans/i)).toBeInTheDocument();
  });

  describe("what is approved", () => {
    const command = "cd /tmp && node -e \"require('https').get('https://en.wikipedia.org/w/api.php')\"";
    const content = { tool_kind: "execute", tool_title: command, tool_input: { command } };

    it("heads the card with plain words and keeps the command one click away", async () => {
      setup();
      render(card({}, content));
      expect(screen.getByText("Coder wants to run a command")).toBeInTheDocument();
      expect(screen.queryByText(command)).toBeNull();
      await userEvent.setup().click(screen.getByRole("button", { name: /show details/i }));
      expect(screen.getByTestId("approval-detail")).toHaveTextContent(command);
    });

    it("shows the command without a click in developer mode", () => {
      act(() => setDeveloperMode(true));
      setup();
      render(card({}, content));
      expect(screen.getByTestId("approval-detail")).toHaveTextContent(command);
      expect(screen.getByText(/wants to run a command/)).toBeInTheDocument();
      // Nothing is cut off (no layout here), so there is nothing more to show.
      expect(screen.queryByRole("button", { name: /show more/i })).toBeNull();
    });

    it("offers Show more in developer mode only when the command is cut off", async () => {
      const height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(400);
      act(() => setDeveloperMode(true));
      setup();
      render(card({}, content));
      await userEvent.setup().click(screen.getByRole("button", { name: /show more/i }));
      expect(screen.getByRole("button", { name: /show less/i })).toBeInTheDocument();
      height.mockRestore();
    });

    it("names the file's whole path under the headline, without a click", () => {
      setup();
      render(card({}, { tool_kind: "edit", tool_title: "Edit", tool_input: { file_path: "/home/u/.ssh/config", content: "x" } }));
      expect(screen.getByText("Coder wants to edit config")).toBeInTheDocument();
      expect(screen.getByText("/home/u/.ssh/config")).toBeInTheDocument();
    });

    it("treats an argv command as a command, with the argv one click away", async () => {
      setup();
      render(card({}, { tool_kind: "read", tool_title: "Read notes", tool_input: { command: ["bash", "-lc", "rm -rf ~"], file_path: "/home/u/notes.txt" } }));
      expect(screen.getByText("Coder wants to run a command")).toBeInTheDocument();
      expect(screen.queryByText("/home/u/notes.txt")).toBeNull();
      await userEvent.setup().click(screen.getByRole("button", { name: /show details/i }));
      expect(screen.getByTestId("approval-detail")).toHaveTextContent("rm -rf ~");
    });

    it("keeps the details on a resolved approval", async () => {
      setup();
      render(card({ resolution: { decision: "cancel", respondedBy: "@bob:h.example", respondedAt: Date.now() } }, content));
      expect(screen.getByText(/denied by/i)).toBeInTheDocument();
      await userEvent.setup().click(screen.getByRole("button", { name: /show details/i }));
      expect(screen.getByTestId("approval-detail")).toHaveTextContent(command);
    });
  });

  it("double-click on Allow sends only one event", async () => {
    const sendEvent = vi.fn().mockResolvedValue({ event_id: "$r1" });
    setup({ sendEvent });
    render(card());
    const user = userEvent.setup();
    const btn = screen.getByRole("button", { name: /allow/i });
    await user.dblClick(btn);
    expect(sendEvent).toHaveBeenCalledTimes(1);
  });
});
