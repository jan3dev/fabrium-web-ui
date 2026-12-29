import { useMemo, useState } from "react";
import { useNavigate, useOutletContext } from "react-router-dom";
import { ArtifactTile, ArtifactsView } from "@/components/artifacts/artifacts-view";
import { artifactKindLabel } from "@/components/artifacts/artifact-card";
import { RoomPicker } from "@/components/dialogs/room-picker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { type SharedArtifact, useArtifactPreview, useSharedArtifacts } from "@/hooks/use-artifacts";
import { toggleArtifactPin, usePinnedArtifacts } from "@/hooks/use-pinned-artifacts";
import { useRoomList } from "@/hooks/use-room-list";
import { copyToClipboard } from "@/lib/browser-actions";
import { pinKey } from "@/events/fabrium-artifact-pins";
import { CREATE_TYPES } from "@/lib/artifacts/hint";
import { artifactPath, threadTargetPath } from "@/lib/matrix/permalinks";
import { setComposerFill } from "@/lib/quote-draft-store";
import type { ArtifactKind } from "@/model/types";
import type { LoggedInOutletContext } from "./logged-in-view";

const START_TEXT: Partial<Record<ArtifactKind, string>> = {
  html: "Make a web page: ",
  react: "Build a React component: ",
  svg: "Draw an SVG image: ",
  code: "Write code: ",
};

const roomPath = (roomId: string) => `/room/${encodeURIComponent(roomId)}`;

export function ArtifactsRoute() {
  const { spaceId } = useOutletContext<LoggedInOutletContext>();
  const artifacts = useSharedArtifacts(spaceId);
  const navigate = useNavigate();
  const defaultRoomId = artifacts?.[0]?.roomId ?? null;
  const [starting, setStarting] = useState<ArtifactKind | null>(null);
  const pins = usePinnedArtifacts();
  const pinned = useMemo(() => new Set(pins.map(pinKey)), [pins]);
  /** A document opens blank, ready to write; every other kind starts as a request in a room. */
  function start(kind: ArtifactKind) {
    if (kind !== "markdown") return setStarting(kind);
    navigate(`/artifacts/new-document${defaultRoomId ? `?room=${encodeURIComponent(defaultRoomId)}` : ""}`);
  }
  return (
    <>
      <ArtifactsView loading={artifacts === null} empty={artifacts?.length === 0} onStart={start}>
        {artifacts?.map((a) => (
          <SharedArtifactTile
            key={`${a.roomId}|${a.artifact.threadRootId}|${a.artifact.identifier}`}
            item={a}
            pinned={pinned.has(pinKey({ roomId: a.roomId, threadId: a.artifact.threadRootId ?? "", identifier: a.artifact.identifier }))}
          />
        ))}
      </ArtifactsView>
      <StartArtifactDialog
        kind={starting}
        defaultRoomId={defaultRoomId}
        onOpenChange={(open) => !open && setStarting(null)}
      />
    </>
  );
}

function SharedArtifactTile({ item: { roomId, roomName, artifact }, pinned }: { item: SharedArtifact; pinned: boolean }) {
  const navigate = useNavigate();
  const [visible, setVisible] = useState(false);
  const { thumbnail, excerpt } = useArtifactPreview(artifact, visible);
  const threadId = artifact.threadRootId;
  const open = threadId ? artifactPath(roomId, threadId, artifact.identifier) : roomPath(roomId);
  return (
    <ArtifactTile
      artifact={artifact}
      roomName={roomName}
      thumbnail={thumbnail}
      excerpt={excerpt}
      onVisible={() => setVisible(true)}
      onOpen={() => navigate(open)}
      onOpenThread={() => navigate(threadId ? threadTargetPath({ roomId, threadId }) : roomPath(roomId))}
      onCopyLink={() => copyToClipboard(`${window.location.origin}${open}`, "Link copied")}
      pinned={pinned}
      onTogglePin={
        threadId
          ? () => void toggleArtifactPin({ roomId, threadId, identifier: artifact.identifier, title: artifact.title, kind: artifact.kind })
          : undefined
      }
    />
  );
}

/**
 * Starts a job for `kind`: the user picks a room, which opens with its composer ready, the
 * kind picked from the Create menu (or a request line for kinds the menu lacks). Nothing is
 * sent until the user sends it.
 */
function StartArtifactDialog({
  kind,
  defaultRoomId,
  onOpenChange,
}: {
  kind: ArtifactKind | null;
  defaultRoomId: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const all = useRoomList();
  const rooms = useMemo(
    () =>
      all
        .filter((r) => r.getMyMembership() === "join" && !r.isSpaceRoom())
        .sort((a, b) => a.name.localeCompare(b.name)),
    [all],
  );
  // undefined = not changed since the dialog opened: the default room.
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const roomId = picked !== undefined ? picked : rooms.some((r) => r.roomId === defaultRoomId) ? defaultRoomId : null;
  const label = kind ? artifactKindLabel(kind).toLowerCase() : "";

  function close() {
    setPicked(undefined);
    onOpenChange(false);
  }

  function start() {
    if (!kind || !roomId) return;
    const create = CREATE_TYPES.find((t) => t.type === kind)?.type;
    setComposerFill(roomId, null, create ? { text: "", create } : { text: START_TEXT[kind] ?? "" });
    close();
    navigate(roomPath(roomId));
  }

  return (
    <Dialog open={kind !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <DialogHeader>
            <DialogTitle>New {label}</DialogTitle>
            <DialogDescription>
              Pick the room where an agent should make it. The room opens with your request ready to finish and send.
            </DialogDescription>
          </DialogHeader>
          <RoomPicker rooms={rooms} value={roomId} onChange={setPicked} />
          <DialogFooter>
            <Button type="button" variant="secondary" size="sm" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!roomId}>
              Continue
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
