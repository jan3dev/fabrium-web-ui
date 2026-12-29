import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { MatrixClientPeg } from "@/client/peg";
import { newDocumentKey } from "@/client/storage";
import { useDocumentEditor } from "@/components/artifacts/document-editor";
import { DocumentDock, DocumentView } from "@/components/artifacts/document-view";
import { RoomPicker } from "@/components/dialogs/room-picker";
import { ArrowLeftIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { mayAuthorArtifact } from "@/events/fabrium-artifact";
import { askAboutDocument, createDocument, startDocumentRequest } from "@/events/fabrium-document";
import { useRoomAgent } from "@/hooks/use-room-agent";
import { useRoomList } from "@/hooks/use-room-list";
import { isBlankDocument } from "@/lib/artifacts/document";
import { artifactPath, threadTargetPath } from "@/lib/matrix/permalinks";
import type { LoggedInOutletContext } from "./logged-in-view";

/** An empty heading: the editor shows it as the title's placeholder, above an empty paragraph. */
const BLANK = "#";

function readDraft(key: string): string {
  try {
    return localStorage.getItem(key) || BLANK;
  } catch {
    return BLANK;
  }
}

function writeDraft(key: string, text: string | null) {
  try {
    if (text === null || isBlankDocument(text)) localStorage.removeItem(key);
    else localStorage.setItem(key, text);
  } catch {
    // No storage: the draft lives as long as the page.
  }
}

/**
 * A new document. An artifact lives in a room's thread, so until the user saves it to a room (or
 * asks Fabrium to write it) the text stays in this browser and nobody else sees it.
 */
export function NewDocumentRoute() {
  const { spaceId } = useOutletContext<LoggedInOutletContext>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const me = MatrixClientPeg.safeGet()?.getUserId() ?? "";
  const key = newDocumentKey(me);
  const [text, setText] = useState(() => readDraft(key));
  const all = useRoomList();
  const rooms = useMemo(
    () =>
      all
        .filter((r) => !r.isSpaceRoom() && mayAuthorArtifact(r, me, false))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [all, me],
  );
  const [picked, setPicked] = useState(() => params.get("room"));
  const roomId = rooms.some((r) => r.roomId === picked) ? picked : null;
  const agent = useRoomAgent(roomId ?? "", spaceId);
  const [saving, setSaving] = useState(false);
  // The thread a save made before it failed: the next try uses it again.
  const made = useRef<{ roomId: string; threadId: string } | null>(null);
  const blank = isBlankDocument(text);

  const editor = useDocumentEditor({
    value: text,
    roomId: "",
    autoFocus: true,
    onChange: (next) => {
      setText(next);
      writeDraft(key, next);
    },
  });

  // The save sends the text as it is now and then drops the draft: words typed meanwhile would be lost.
  useEffect(() => {
    editor?.setEditable(!saving, false);
  }, [editor, saving]);

  // Not in a room yet: the browser asks before a reload or a close, although the draft stays.
  useEffect(() => {
    if (blank) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [blank]);

  /** Saves the document, sends `prompt` when given, and opens the result; false when something was not sent. */
  async function save(prompt?: string): Promise<boolean> {
    const client = MatrixClientPeg.safeGet();
    if (!client || !roomId || saving) return false;
    setSaving(true);
    try {
      if (blank) {
        if (!prompt || !agent) return false;
        const threadId = await startDocumentRequest(client, roomId, prompt, agent);
        navigate(threadTargetPath({ roomId, threadId }));
        return true;
      }
      const { threadId, identifier } = await createDocument(client, roomId, text, {
        threadId: made.current?.roomId === roomId ? made.current.threadId : undefined,
        onThread: (id) => {
          made.current = { roomId, threadId: id };
        },
      });
      writeDraft(key, null);
      navigate(artifactPath(roomId, threadId, identifier), { replace: true });
      if (prompt && agent)
        await askAboutDocument(client, roomId, threadId, identifier, prompt, agent).catch(() =>
          toast.error("The document is saved, but the request to Fabrium was not sent."),
        );
      return true;
    } catch (err) {
      toast.error(`Could not save the document. ${err instanceof Error ? err.message : ""}`.trim());
      return false;
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="New document" className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <IconButton icon={<ArrowLeftIcon />} label="Back to artifacts" onClick={() => navigate("/artifacts")} />
        <div className="mr-auto">
          <h1 className="font-heading text-subtitle font-medium">New document</h1>
          {blank ? null : (
            <p className="text-caption1 text-text-secondary">Draft: only in this browser until you save it to a room. Sign-out deletes it.</p>
          )}
        </div>
        <div className="w-64 max-w-full">
          <RoomPicker rooms={rooms} value={roomId} onChange={setPicked} />
        </div>
        <Button size="sm" disabled={blank || !roomId || saving} onClick={() => void save()}>
          Save to room
        </Button>
      </header>
      <div className="min-h-0 flex-1">
        <DocumentView text={text} roomId="" editor={editor} />
      </div>
      {editor ? (
        <DocumentDock
          editor={editor}
          onAsk={save}
          askBlocked={!roomId ? "Pick a room to ask Fabrium" : !agent ? "No agent in this room" : null}
          placeholder={blank ? "Ask Fabrium to write this document" : undefined}
        />
      ) : null}
    </section>
  );
}
