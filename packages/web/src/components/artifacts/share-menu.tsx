import { useState } from "react";
import { InviteUserDialog } from "@/components/dialogs/invite-user";
import { ShareIcon } from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { useMyPowerLevel } from "@/hooks/use-my-power-level";
import { copyToClipboard } from "@/lib/browser-actions";

/** Shares an artifact: its link, which the room's members can open, and an invite to that room. */
export function ShareMenu({
  roomId,
  workforceSpaceId,
  path,
}: {
  roomId: string;
  workforceSpaceId: string | null;
  path: string;
}) {
  const { canInvite } = useMyPowerLevel(roomId);
  const [inviting, setInviting] = useState(false);
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <IconButton size="small" icon={<ShareIcon />} label="Share" tooltip={false} data-testid="artifact-share" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onSelect={() => copyToClipboard(`${window.location.origin}${path}`, "Link copied")}>
            Copy link
          </DropdownMenuItem>
          {canInvite && workforceSpaceId ? (
            <DropdownMenuItem onSelect={() => setInviting(true)}>Invite people to the room</DropdownMenuItem>
          ) : null}
          <p className="px-2 py-1 text-caption1 text-text-secondary">Only members of this room can open the link.</p>
        </DropdownMenuContent>
      </DropdownMenu>
      {workforceSpaceId ? (
        <InviteUserDialog open={inviting} roomId={roomId} spaceId={workforceSpaceId} onOpenChange={setInviting} />
      ) : null}
    </>
  );
}
