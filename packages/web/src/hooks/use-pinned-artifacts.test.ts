import { ClientEvent } from "matrix-js-sdk";
import { expect, it, vi } from "vitest";
import { MatrixClientPeg } from "@/client/peg";
import { decodeArtifactPins, PinnedArtifactsType } from "@/events/fabrium-artifact-pins";
import type { ArtifactPin } from "@/model/types";
import { toggleArtifactPin } from "./use-pinned-artifacts";

const pin = (identifier: string): ArtifactPin => ({ roomId: "!r:h", threadId: "$t", identifier, title: identifier, kind: "html" });

it("keeps both pins when two toggles run before sync echoes the first", async () => {
  // Like the homeserver: a write reaches the local store only with a later sync.
  let stored: unknown = null;
  const listeners = new Set<(ev: unknown) => void>();
  const event = () => ({ getType: () => PinnedArtifactsType, getContent: () => stored });
  vi.spyOn(MatrixClientPeg, "safeGet").mockReturnValue({
    getAccountData: () => (stored ? event() : undefined),
    setAccountData: async (_type: string, content: unknown) => {
      setTimeout(() => {
        stored = content;
        for (const fn of [...listeners]) fn(event());
      }, 10);
    },
    on: (name: string, fn: (ev: unknown) => void) => name === ClientEvent.AccountData && listeners.add(fn),
    off: (_name: string, fn: (ev: unknown) => void) => listeners.delete(fn),
  } as never);

  void toggleArtifactPin(pin("a"));
  await toggleArtifactPin(pin("b"));

  expect(decodeArtifactPins(stored).map((p) => p.identifier)).toEqual(["a", "b"]);
  expect(listeners.size).toBe(0);
});
