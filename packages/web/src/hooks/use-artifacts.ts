import { ClientEvent, EventType, type MatrixEvent, RoomEvent, type SyncState } from "matrix-js-sdk";
import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { MatrixClientPeg } from "@/client/peg";
import { ArtifactEventType, MAX_ARTIFACT_BYTES, sha256Hex } from "@/events/fabrium-artifact";
import {
  cachedThumbnail,
  EXCERPT_KINDS,
  RASTER_KINDS,
  renderThumbnail,
  thumbnailKey,
} from "@/lib/artifacts/thumbnail";
import { fetchAuthedMedia } from "@/lib/matrix/authed-media";
import { toTimelineMessages } from "@/model/from-matrix";
import type { ArtifactVersion, TimelineMessage } from "@/model/types";
import { allRoomEvents } from "./use-timeline";
import { useWorkforce } from "./use-workforce";

/** The side panels beside a thread: an artifact or a preview, one at a time. */
const PANEL_KEYS = ["artifact", "version", "section", "preview"];

/** Search params with `id` as the open thread; artifacts and previews belong to their thread, so a new thread closes them. */
export function withThread(prev: URLSearchParams, id: string): URLSearchParams {
  const next = new URLSearchParams(prev);
  next.set("thread", id);
  next.delete("event");
  next.delete("pane");
  if (prev.get("thread") !== id) for (const k of PANEL_KEYS) next.delete(k);
  return next;
}

/** Search params with one side panel open, beside `threadId` when given; it closes the other panel. */
export function withPanel(
  prev: URLSearchParams,
  threadId: string | null | undefined,
  panel: Record<string, string>,
): URLSearchParams {
  const next =
    threadId && prev.get("thread") !== threadId ? withThread(prev, threadId) : new URLSearchParams(prev);
  for (const k of PANEL_KEYS) next.delete(k);
  for (const [k, v] of Object.entries(panel)) next.set(k, v);
  return next;
}

/**
 * The open artifact lives in the URL beside `?thread=`: `?artifact=<identifier>`
 * and `&version=<event id>` (absent = the latest version). `&section=<slug>` is the
 * document heading a link points at.
 */
export function useArtifactRoute() {
  const [params, setParams] = useSearchParams();
  const open = useCallback(
    (identifier: string, versionEventId?: string, threadId?: string | null) =>
      setParams((prev) =>
        withPanel(
          prev,
          threadId,
          versionEventId ? { artifact: identifier, version: versionEventId } : { artifact: identifier },
        ),
      ),
    [setParams],
  );
  const close = useCallback(
    () =>
      setParams((prev) => {
        const next = new URLSearchParams(prev);
        for (const k of ["artifact", "version", "section"]) next.delete(k);
        return next;
      }),
    [setParams],
  );
  const showSection = useCallback(
    (slug: string) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("section", slug);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  return {
    section: params.get("section"),
    showSection,
    identifier: params.get("artifact"),
    versionEventId: params.get("version"),
    open,
    close,
  };
}

/** Every artifact version among a thread's replies (`useThreadEntries`), oldest first. */
export function useThreadArtifacts(replies: readonly TimelineMessage[]): ArtifactVersion[] {
  return useMemo(
    () =>
      replies
        .filter((m) => m.kind === "artifact")
        .map((m) => m.raw as ArtifactVersion),
    [replies],
  );
}

/** Fetched media texts by head event id (the content a version shows); the oldest goes past `MAX_CACHED`. */
const texts = new Map<string, Promise<string>>();
const MAX_CACHED = 16;

function loadText(version: ArtifactVersion): Promise<string> {
  const hit = texts.get(version.headEventId);
  if (hit) return hit;
  const client = MatrixClientPeg.safeGet();
  const pending = (async () => {
    if (!client || !version.mxc)
      throw new Error("The artifact has no content.");
    const buf = await (
      await fetchAuthedMedia(client, version.mxc)
    ).arrayBuffer();
    if (buf.byteLength > MAX_ARTIFACT_BYTES)
      throw new Error("The artifact is too large to show.");
    // The event pins the bytes; media that does not match was swapped.
    if ((await sha256Hex(buf)) !== version.sha256)
      throw new Error("The artifact content does not match its checksum.");
    return new TextDecoder().decode(buf);
  })();
  pending.catch(() => texts.delete(version.headEventId));
  texts.set(version.headEventId, pending);
  if (texts.size > MAX_CACHED) texts.delete(texts.keys().next().value!);
  return pending;
}

/** A version's content: inline, or fetched from the media repo. */
export function useArtifactText(version: ArtifactVersion | undefined): {
  text: string | null;
  error: string | null;
} {
  const [state, setState] = useState<{
    id: string;
    text: string | null;
    error: string | null;
  }>({
    id: "",
    text: null,
    error: null,
  });
  useEffect(() => {
    if (!version || version.body !== undefined) return;
    let live = true;
    loadText(version).then(
      (text) => live && setState({ id: version.headEventId, text, error: null }),
      (err: unknown) =>
        live &&
        setState({
          id: version.headEventId,
          text: null,
          error: err instanceof Error ? err.message : String(err),
        }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the head event fixes the content; `version` is a new object on every timeline update
  }, [version?.headEventId, version?.body]);
  if (!version) return { text: null, error: null };
  if (version.body !== undefined) return { text: version.body, error: null };
  return state.id === version.headEventId ? state : { text: null, error: null };
}

/** An artifact in a room the user has joined. */
export interface SharedArtifact {
  roomId: string;
  roomName: string;
  artifact: ArtifactVersion;
}

const changedAt = (a: ArtifactVersion) => a.edited?.at ?? a.createdAt;

/** The latest version per room + thread + identifier, most recently changed first. */
export function latestPerArtifact(items: readonly SharedArtifact[]): SharedArtifact[] {
  const best = new Map<string, SharedArtifact>();
  for (const item of items) {
    const key = `${item.roomId}|${item.artifact.threadRootId ?? ""}|${item.artifact.identifier}`;
    const seen = best.get(key);
    if (!seen || item.artifact.version > seen.artifact.version) best.set(key, item);
  }
  return [...best.values()].sort((a, b) => changedAt(b.artifact) - changedAt(a.artifact));
}

/**
 * Artifacts in every joined room, latest version each; null until the first sync is done.
 */
export function useSharedArtifacts(workforceSpaceId: string | null): SharedArtifact[] | null {
  const roster = useWorkforce(workforceSpaceId ?? "");
  const [tick, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const unsubPeg = MatrixClientPeg.subscribe(bump);
    const client = MatrixClientPeg.safeGet();
    if (!client) return unsubPeg;
    const onTimeline = (ev: MatrixEvent) => {
      if (ev.getType() === ArtifactEventType || ev.getType() === EventType.RoomRedaction) bump();
    };
    const onSync = (state: SyncState, prev: SyncState | null) => {
      if (state !== prev) bump();
    };
    client.on(RoomEvent.Timeline, onTimeline);
    client.on(RoomEvent.TimelineReset, bump);
    client.on(RoomEvent.MyMembership, bump);
    client.on(ClientEvent.Room, bump);
    client.on(ClientEvent.Sync, onSync);
    return () => {
      client.off(RoomEvent.Timeline, onTimeline);
      client.off(RoomEvent.TimelineReset, bump);
      client.off(RoomEvent.MyMembership, bump);
      client.off(ClientEvent.Room, bump);
      client.off(ClientEvent.Sync, onSync);
      unsubPeg();
    };
  }, []);
  return useMemo(() => {
    void tick;
    const client = MatrixClientPeg.safeGet();
    if (!client?.isInitialSyncComplete()) return null;
    const found: SharedArtifact[] = [];
    for (const room of client.getRooms()) {
      if (room.getMyMembership() !== "join" || room.isSpaceRoom()) continue;
      const events = allRoomEvents(room).filter((ev) => ev.getType() === ArtifactEventType);
      if (events.length === 0) continue;
      // The mapper folds saves and checks authors against the room, as in the thread.
      for (const m of toTimelineMessages(events, room, roster))
        if (m.kind === "artifact") found.push({ roomId: room.roomId, roomName: room.name, artifact: m.raw as ArtifactVersion });
    }
    return latestPerArtifact(found);
  }, [tick, roster]);
}

/** An object URL for `blob`, revoked when it changes or the caller unmounts. */
function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}

/**
 * What a card shows once it is `visible`: a thumbnail (from the cache, else drawn once and
 * stored), or a text excerpt for markdown and code. Nothing for other kinds or on failure.
 */
export function useArtifactPreview(
  artifact: ArtifactVersion,
  visible: boolean,
): { thumbnail: string | null; excerpt: string | null } {
  const raster = RASTER_KINDS.has(artifact.kind);
  const key = thumbnailKey(artifact);
  // blob null = a cache miss: the content is needed to draw it.
  const [cached, setCached] = useState<{ key: string; blob: Blob | null } | null>(null);
  const hit = cached?.key === key ? cached : null;
  const needText = visible && (EXCERPT_KINDS.has(artifact.kind) || (raster && hit !== null && hit.blob === null));
  const { text } = useArtifactText(needText ? artifact : undefined);

  useEffect(() => {
    if (!visible || !raster) return;
    let live = true;
    cachedThumbnail(key).then(
      (blob) => live && setCached({ key, blob }),
      () => live && setCached({ key, blob: null }),
    );
    return () => {
      live = false;
    };
  }, [visible, raster, key]);

  useEffect(() => {
    if (!raster || text === null || !hit || hit.blob !== null) return;
    let live = true;
    renderThumbnail(artifact.kind, text, key).then(
      (blob) => live && setCached({ key, blob }),
      // A browser that taints the canvas, or markup that does not parse: the placeholder stays.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [raster, text, hit, key, artifact.kind]);

  const thumbnail = useObjectUrl(hit?.blob ?? null);
  const excerpt = EXCERPT_KINDS.has(artifact.kind) && text !== null ? text.slice(0, 1500) : null;
  return { thumbnail, excerpt };
}
