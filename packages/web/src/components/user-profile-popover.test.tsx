import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeFakeClient, makeRoom, mkMatrixEvent } from "../../test/factories";
import { MatrixClientPeg } from "../client/peg";
import { WorkforceSpaceContext } from "../hooks/use-workforce";
import { UserProfilePopover } from "./user-profile-popover";

const ME = "@me:h.example";
const ROOM = "!room:h.example";
const SPACE = "!workforce:h.example";
/** A space anyone could invite you to; its roster must not count. */
const ROGUE_SPACE = "!rogue:h.example";
const CODER = "@coder:h.example";
const ALICE = "@alice:h.example";

const LEVELS: Record<string, number> = { [ME]: 100, [ALICE]: 50, "@bob:h.example": 0, [CODER]: 0 };

/** A room with a few people and one agent, listed in a workforce roster; another space falsely lists Alice. */
function seedPeopleClient() {
  const client = makeFakeClient({ userId: ME });
  const room = makeRoom(ROOM, { client, myUserId: ME, powerLevels: LEVELS });
  room.name = "payments";
  const names: Record<string, string> = { [ME]: "Me", [ALICE]: "Alice", "@bob:h.example": "Bob", [CODER]: "coder" };
  room.currentState.setStateEvents(
    Object.keys(LEVELS).map((uid) =>
      mkMatrixEvent({
        roomId: ROOM,
        sender: uid,
        type: "m.room.member",
        stateKey: uid,
        content: { membership: "join", displayname: names[uid] },
      }),
    ),
  );
  room.updateMyMembership("join");
  const space = makeRoom(SPACE, { client, myUserId: ME });
  space.name = "Acme";
  space.currentState.setStateEvents([
    mkMatrixEvent({ roomId: SPACE, sender: ME, type: "m.room.create", stateKey: "", content: { type: "m.space" } }),
    mkMatrixEvent({
      roomId: SPACE,
      sender: "@zooid:h.example",
      type: "dev.zooid.workforce",
      stateKey: "",
      content: {
        version: 1,
        agents: [{ user_id: CODER, name: "coder", persona: "Coder", project: "Payments", rooms: [ROOM] }],
      },
    }),
  ]);
  const rogue = makeRoom(ROGUE_SPACE, { client, myUserId: ME });
  rogue.currentState.setStateEvents([
    mkMatrixEvent({ roomId: ROGUE_SPACE, sender: ALICE, type: "m.room.create", stateKey: "", content: { type: "m.space" } }),
    mkMatrixEvent({
      roomId: ROGUE_SPACE,
      sender: ALICE,
      type: "dev.zooid.workforce",
      stateKey: "",
      content: { version: 1, agents: [{ user_id: ALICE, name: "alice", persona: "Security", project: "Root" }] },
    }),
  ]);
  const rooms = new Map([
    [ROOM, room],
    [SPACE, space],
    [ROGUE_SPACE, rogue],
  ]);
  Object.assign(client as unknown as Record<string, unknown>, {
    getRoom: (id: string) => rooms.get(id) ?? null,
    getRooms: () => [...rooms.values()],
    kick: async () => undefined,
    ban: async () => undefined,
  });
  MatrixClientPeg.injectClientForTest(client);
}

afterEach(() => MatrixClientPeg.reset());

function renderPopover(userId: string) {
  render(
    <WorkforceSpaceContext.Provider value={SPACE}>
      <MemoryRouter>
        <Routes>
          <Route
            path="/"
            element={
              <UserProfilePopover userId={userId} roomId={ROOM}>
                <button type="button">open</button>
              </UserProfilePopover>
            }
          />
          <Route
            path="/room/:roomId"
            element={<div data-testid="room-page" />}
          />
        </Routes>
      </MemoryRouter>
    </WorkforceSpaceContext.Provider>,
  );
  return userEvent.click(screen.getByRole("button", { name: "open" }));
}

describe("<UserProfilePopover>", () => {
  it("shows an agent's persona, project and rooms, and no new-DM button", async () => {
    seedPeopleClient();
    await renderPopover(CODER);
    expect(screen.getByText("coder · Payments")).toBeInTheDocument();
    expect(screen.getByText("Coder")).toBeInTheDocument();
    expect(screen.getByText("Agent")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "payments" })).toHaveAttribute(
      "href",
      `/room/${ROOM}`,
    );
    expect(screen.queryByRole("button", { name: /message/i })).toBeNull();
  });

  it("creates a DM with a person and opens it, whatever another space's roster claims", async () => {
    seedPeopleClient();
    const client = MatrixClientPeg.get() as unknown as Record<string, unknown>;
    client.createRoom = vi.fn(async () => ({ room_id: "!dm:h.example" }));
    client.setAccountData = vi.fn(async () => undefined);
    await renderPopover(ALICE);
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.queryByText("Agent")).toBeNull();
    expect(screen.queryByText(/Security/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /message/i }));
    await waitFor(() =>
      expect(screen.getByTestId("room-page")).toBeInTheDocument(),
    );
    expect(client.createRoom).toHaveBeenCalledWith(
      expect.objectContaining({ is_direct: true, invite: [ALICE] }),
    );
  });
});
