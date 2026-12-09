import { ARTIFACT_KINDS, type ArtifactKind, type ArtifactPin } from "@/model/types";

/**
 * The artifacts a user pinned to their sidebar: account data, so it follows them across
 * devices and no one else sees it. Reads untrusted input: pins that do not fit are dropped.
 */
export const PinnedArtifactsType = "dev.fabrium.pinned_artifacts";

export const MAX_PINS = 50;
const MAX_TITLE = 120;
const ROOM_ID = /^![^\s]{1,254}$/;
const EVENT_ID = /^\$[^\s]{1,254}$/;
/** The daemon's artifact identifier rule (`transport-matrix/src/artifacts.ts`). */
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

/** One artifact's identity: its room, thread and identifier. */
export const pinKey = (p: Pick<ArtifactPin, "roomId" | "threadId" | "identifier">) =>
  `${p.roomId} ${p.threadId} ${p.identifier}`;

/** The pins in a `dev.fabrium.pinned_artifacts` content, in its order; duplicates dropped. */
export function decodeArtifactPins(content: unknown): ArtifactPin[] {
  const raw = (content as { pins?: unknown } | null | undefined)?.pins;
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const pins: ArtifactPin[] = [];
  for (const item of raw) {
    if (pins.length === MAX_PINS) break;
    const r = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    if (typeof r.room_id !== "string" || !ROOM_ID.test(r.room_id)) continue;
    if (typeof r.thread_id !== "string" || !EVENT_ID.test(r.thread_id)) continue;
    if (typeof r.identifier !== "string" || !IDENTIFIER.test(r.identifier)) continue;
    if (!ARTIFACT_KINDS.includes(r.kind as ArtifactKind)) continue;
    const title = typeof r.title === "string" ? r.title.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim() : "";
    const pin: ArtifactPin = {
      roomId: r.room_id,
      threadId: r.thread_id,
      identifier: r.identifier,
      title: (title || r.identifier).slice(0, MAX_TITLE),
      kind: r.kind as ArtifactKind,
    };
    if (seen.has(pinKey(pin))) continue;
    seen.add(pinKey(pin));
    pins.push(pin);
  }
  return pins;
}

export function encodeArtifactPins(pins: readonly ArtifactPin[]): Record<string, unknown> {
  return {
    pins: pins.map((p) => ({ room_id: p.roomId, thread_id: p.threadId, identifier: p.identifier, title: p.title, kind: p.kind })),
  };
}

/** `pins` without `pin` if it is there, else with it added last. Null when the list is full. */
export function togglePin(pins: readonly ArtifactPin[], pin: ArtifactPin): ArtifactPin[] | null {
  const rest = pins.filter((p) => pinKey(p) !== pinKey(pin));
  if (rest.length < pins.length) return rest;
  return pins.length >= MAX_PINS ? null : [...pins, pin];
}
