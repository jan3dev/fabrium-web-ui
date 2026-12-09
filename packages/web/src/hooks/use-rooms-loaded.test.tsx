import { act, renderHook } from "@testing-library/react";
import { ClientEvent, type SyncState } from "matrix-js-sdk";
import { afterEach, expect, it } from "vitest";
import { makeFakeClient } from "../../test/factories";
import { MatrixClientPeg } from "../client/peg";
import { useRoomsLoaded } from "./use-rooms-loaded";

afterEach(() => MatrixClientPeg.reset());

it("is false until the first sync result, then stays true through a sync error", () => {
  const client = makeFakeClient({ userId: "@me:h.example" });
  let state: SyncState | null = null;
  (client as unknown as { getSyncState: () => SyncState | null }).getSyncState = () => state;
  MatrixClientPeg.injectClientForTest(client);
  const { result } = renderHook(() => useRoomsLoaded());
  expect(result.current).toBe(false);

  const emit = (next: SyncState) =>
    act(() => {
      state = next;
      (client as unknown as { emit: (e: string, ...a: unknown[]) => void }).emit(ClientEvent.Sync, next, null);
    });
  emit("PREPARED" as SyncState);
  expect(result.current).toBe(true);
  emit("ERROR" as SyncState);
  expect(result.current).toBe(true);
});
