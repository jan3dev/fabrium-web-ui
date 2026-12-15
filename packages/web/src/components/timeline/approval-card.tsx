import { ApprovalEventType } from "../../events/approval";
import { useApproval } from "../../hooks/use-approval";
import { useMyPowerLevel } from "../../hooks/use-my-power-level";
import { useNow } from "../../hooks/use-now";
import { useUserName } from "../../hooks/use-user-name";
import { useDeveloperMode } from "@/hooks/use-developer-mode";
import { approvalAction, approvalPath } from "@/lib/agent-activity/tool-summary";
import { shortAgentName } from "@/lib/sender";
import type { ApprovalView } from "@/model/agent-activity";
import type { ActorSummary } from "@/model/types";
import { ApprovalCardView } from "./approval-card-view";

export function ApprovalCard({
  roomId,
  approval,
  agent,
}: {
  roomId: string;
  approval: ApprovalView;
  agent: ActorSummary;
}) {
  const { request, resolution, expired, viewerIsAgent } = approval;
  const power = useMyPowerLevel(roomId);
  const { state, error, send } = useApproval(roomId, request, resolution !== null);
  const respondedBy = useUserName(resolution?.respondedBy ?? "", roomId);
  const now = useNow();

  const developer = useDeveloperMode();
  const { toolKind, toolTitle, toolInput } = request;
  const action = approvalAction(toolKind, toolTitle, toolInput);
  const blockedReason = viewerIsAgent
    ? "Only humans can answer an approval."
    : power.canSendEvent(ApprovalEventType.Response)
      ? undefined
      : "You have insufficient permission to respond to this approval.";

  return (
    <ApprovalCardView
      agentName={agent.displayName}
      title={`${shortAgentName(agent.displayName)} wants to ${action}`}
      // Which file exactly, in both modes. A generic "use a tool" gains from the
      // agent's own title; a short one only, never a command.
      subtitle={
        approvalPath(toolInput) ??
        (action === "use a tool" && toolTitle && toolTitle.length <= 80 && !toolTitle.includes("\n") ? toolTitle : undefined)
      }
      detail={approvalDetail(toolTitle, toolInput)}
      developer={developer}
      resolution={resolution ? { ...resolution, respondedBy } : undefined}
      expired={expired}
      error={error ?? undefined}
      blockedReason={blockedReason}
      options={request.options}
      sending={state === "sending"}
      now={now}
      onRespond={send}
    />
  );
}

/** Exactly what is approved: the command as written, then any other input; the title when there is no input. */
function approvalDetail(title: string | undefined, input: unknown): string | undefined {
  if (input === undefined || input === null) return title;
  const { command, ...rest } = input as Record<string, unknown>;
  if (typeof command !== "string") return safeStringify(input);
  return Object.keys(rest).length > 0 ? `${command}\n\n${safeStringify(rest)}` : command;
}

function safeStringify(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}
