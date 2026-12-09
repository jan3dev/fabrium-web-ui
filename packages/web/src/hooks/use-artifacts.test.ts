import { describe, expect, it } from "vitest";
import type { ArtifactVersion } from "@/model/types";
import { latestPerArtifact, type SharedArtifact } from "./use-artifacts";

const item = (
  roomId: string,
  thread: string,
  identifier: string,
  version: number,
  createdAt: number,
  editedAt?: number,
): SharedArtifact => ({
  roomId,
  roomName: roomId,
  artifact: {
    eventId: `$${identifier}${version}`,
    headEventId: `$${identifier}${version}`,
    identifier,
    kind: "html",
    title: identifier,
    body: "",
    version,
    createdAt,
    author: { id: "@a:h", kind: "agent", displayName: "A", avatarUrl: null },
    threadRootId: thread,
    edited: editedAt
      ? { by: { id: "@u:h", kind: "human", displayName: "U", avatarUrl: null }, at: editedAt, saves: 1 }
      : undefined,
  } satisfies ArtifactVersion,
});

describe("latestPerArtifact", () => {
  it("keeps the latest version per room, thread and identifier, most recently changed first", () => {
    const out = latestPerArtifact([
      item("!r", "$t", "page", 1, 10),
      item("!r", "$t", "page", 2, 20),
      // The same identifier in another thread and in another room: other artifacts.
      item("!r", "$u", "page", 1, 30),
      item("!s", "$t", "page", 1, 5, 40),
    ]);
    expect(out.map((a) => `${a.roomId} ${a.artifact.threadRootId} v${a.artifact.version}`)).toEqual([
      "!s $t v1",
      "!r $u v1",
      "!r $t v2",
    ]);
  });
});
