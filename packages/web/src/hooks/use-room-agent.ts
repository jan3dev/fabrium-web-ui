import { useMembers } from "./use-members";
import { useWorkforce } from "./use-workforce";

/** The agent a request in a room goes to when its thread has none yet: the roster's first one in the room. */
export function useRoomAgent(roomId: string, workforceSpaceId: string | null): string | undefined {
  const members = useMembers(roomId);
  const { agents } = useWorkforce(workforceSpaceId ?? "");
  return agents.find((a) => members.some((m) => m.userId === a.userId))?.userId;
}
