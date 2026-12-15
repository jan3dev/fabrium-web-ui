import { renderHook } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useUserName } from "./use-user-name";

const clientRef: {
  current: {
    getRoom: (r: string) => unknown;
    getUser: (u: string) => unknown;
    getUserId?: () => string | null;
    getRooms?: () => unknown[];
    on?: () => void;
    off?: () => void;
  } | null;
} = { current: null };

vi.mock("../client/peg", () => ({
  MatrixClientPeg: {
    safeGet: () => clientRef.current,
    subscribe: () => () => {},
  },
}));

function fakeRoom(members: Record<string, { name: string }>) {
  return {
    getMember: (userId: string) =>
      members[userId] ? { userId, name: members[userId].name } : null,
    currentState: { on: () => {}, off: () => {} },
    on: () => {},
    off: () => {},
  };
}

beforeEach(() => {
  clientRef.current = null;
});

describe("useUserName", () => {
  it("returns the room-member displayname when a roomId is supplied", () => {
    clientRef.current = {
      getUserId: () => null,
      getRoom: () => fakeRoom({ "@docs:localhost": { name: "Docs Agent" } }) as never,
      getUser: () => null,
    };
    const { result } = renderHook(() =>
      useUserName("@docs:localhost", "!r:localhost"),
    );
    expect(result.current).toBe("Docs Agent");
  });

  it("falls back to the global profile when no roomId is supplied", () => {
    clientRef.current = {
      getUserId: () => null,
      getRoom: () => null,
      getUser: () => ({ displayName: "Docs Agent", on: () => {}, off: () => {} }) as never,
    };
    const { result } = renderHook(() => useUserName("@docs:localhost"));
    expect(result.current).toBe("Docs Agent");
  });

  it("falls back to the localpart when neither member nor profile is known", () => {
    clientRef.current = {
      getUserId: () => null,
      getRoom: () => null,
      getUser: () => null,
      // The room is unknown, so the hook waits for it to sync in.
      on: () => {},
      off: () => {},
    };
    const { result } = renderHook(() =>
      useUserName("@docs:localhost", "!r:localhost"),
    );
    expect(result.current).toBe("docs");
  });

  it("falls back to the localpart when the peg has no client", () => {
    clientRef.current = null;
    const { result } = renderHook(() => useUserName("@docs:localhost"));
    expect(result.current).toBe("docs");
  });

  it("names me from a room I am in while my profile has not loaded", () => {
    const me = "@me:localhost";
    clientRef.current = {
      getUserId: () => me,
      getRoom: () => null,
      // The SDK's placeholder until the first live sync: the display name is the ID.
      getUser: () => ({ displayName: me, on: () => {}, off: () => {} }) as never,
      getRooms: () => [fakeRoom({}), fakeRoom({ [me]: { name: "Me" } })],
    };
    expect(renderHook(() => useUserName(me)).result.current).toBe("Me");
  });
});
