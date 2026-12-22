import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../../app";
import { MatrixClientPeg } from "../../client/peg";
import {
  mswServer,
  relaxUnhandled,
  stubStartClient,
  stubSyncWithRooms,
} from "../../../test/setup";
import { makeVm } from "../../../test/vm-fixtures";

const HS = "https://h.example";
const me = "@alice:h.example";

/** The rail button marked as the current workspace. */
const activeWorkspace = () => {
  const el = document.querySelector(
    'nav[aria-label="Workspaces"] [aria-current="true"]',
  );
  return el?.getAttribute("aria-label") ?? "";
};

/** Every rail button marked current, by label. */
const currentInRail = () =>
  Array.from(
    document.querySelectorAll(
      'nav[aria-label="Workspaces"] [aria-current="true"]',
    ),
    (el) => el.getAttribute("aria-label"),
  );

/** A joined space, as the sync stub describes it. */
const space = (roomId: string, name: string) => ({
  roomId,
  myUserId: me,
  state: [
    {
      type: "m.room.create",
      sender: me,
      stateKey: "",
      content: { type: "m.space" },
    },
    { type: "m.room.name", sender: me, stateKey: "", content: { name } },
  ],
});

describe("<LoggedInView /> sidebar polish", () => {
  beforeEach(() => {
    relaxUnhandled();
    stubStartClient(HS);
    localStorage.setItem(
      "zoon:session",
      JSON.stringify({
        homeserverUrl: HS,
        accessToken: "tok",
        userId: me,
        deviceId: "DEV1",
      }),
    );
  });
  afterEach(() => {
    MatrixClientPeg.reset();
    localStorage.clear();
  });

  it("renders the workspace rail, top bar and sidebar", async () => {
    render(<App config={{ homeserverUrl: HS }} />);
    await waitFor(() =>
      expect(screen.getByTestId("logged-in-view")).toBeInTheDocument(),
    );
    expect(document.querySelector('[data-slot="sidebar"]')).not.toBeNull();
    expect(screen.getByTestId("top-bar")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /user menu/i }),
    ).toBeInTheDocument();
    // The minimal sync stub doesn't seed the workforce space, so scope falls
    // back to Home.
    expect(activeWorkspace()).toBe("Home");
  });

  it("auto-selects the sole joined space when the workforce space doesn't resolve", async () => {
    stubSyncWithRooms(HS, [
      {
        roomId: "!ops:h.example",
        myUserId: me,
        state: [
          {
            type: "m.room.create",
            sender: me,
            stateKey: "",
            content: { type: "m.space" },
          },
          {
            type: "m.room.name",
            sender: me,
            stateKey: "",
            content: { name: "Ops" },
          },
        ],
      },
    ]);
    render(<App config={{ homeserverUrl: HS }} />);
    await waitFor(() => expect(activeWorkspace()).toMatch(/^Ops/));
  });

  it("stays on Home when joined to multiple spaces and none resolves as the workforce space", async () => {
    stubSyncWithRooms(HS, [
      {
        roomId: "!ops:h.example",
        myUserId: me,
        state: [
          {
            type: "m.room.create",
            sender: me,
            stateKey: "",
            content: { type: "m.space" },
          },
          {
            type: "m.room.name",
            sender: me,
            stateKey: "",
            content: { name: "Ops" },
          },
        ],
      },
      {
        roomId: "!eng:h.example",
        myUserId: me,
        state: [
          {
            type: "m.room.create",
            sender: me,
            stateKey: "",
            content: { type: "m.space" },
          },
          {
            type: "m.room.name",
            sender: me,
            stateKey: "",
            content: { name: "Eng" },
          },
        ],
      },
    ]);
    render(<App config={{ homeserverUrl: HS }} />);
    await waitFor(() =>
      expect(screen.getByTestId("logged-in-view")).toBeInTheDocument(),
    );
    expect(activeWorkspace()).toBe("Home");
  });

  it("toggles the sidebar with Cmd-B / Ctrl-B", async () => {
    const user = userEvent.setup();
    render(<App config={{ homeserverUrl: HS }} />);
    await waitFor(() =>
      expect(screen.getByTestId("logged-in-view")).toBeInTheDocument(),
    );
    const sidebar = document.querySelector(
      '[data-slot="sidebar"]',
    ) as HTMLElement;
    expect(sidebar).not.toBeNull();
    expect(sidebar.getAttribute("data-state")).toBe("expanded");

    await user.keyboard("{Meta>}b{/Meta}");
    await waitFor(() =>
      expect(sidebar.getAttribute("data-state")).toBe("collapsed"),
    );

    await user.keyboard("{Meta>}b{/Meta}");
    await waitFor(() =>
      expect(sidebar.getAttribute("data-state")).toBe("expanded"),
    );
  });

  it("keeps a collapsed sidebar collapsed across a reload", async () => {
    localStorage.setItem("fabrium:sidebar-open", "false");
    render(<App config={{ homeserverUrl: HS }} />);
    await waitFor(() =>
      expect(screen.getByTestId("logged-in-view")).toBeInTheDocument(),
    );
    expect(
      document
        .querySelector('[data-slot="sidebar"]')
        ?.getAttribute("data-state"),
    ).toBe("collapsed");
  });

  it("opens the room pane from ?pane= and closes it with Escape", async () => {
    stubSyncWithRooms(HS, [
      {
        roomId: "!r:h.example",
        myUserId: me,
        state: [
          {
            type: "m.room.name",
            sender: me,
            stateKey: "",
            content: { name: "general" },
          },
        ],
      },
    ]);
    const user = userEvent.setup();
    render(
      <App
        config={{ homeserverUrl: HS }}
        initialRoute="/room/!r:h.example?pane=info"
      />,
    );
    expect(
      await screen.findByRole("complementary", { name: "Room info" }),
    ).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "Room info" }),
      ).toBeNull(),
    );
  });

  it("opens a thread in the right pane from its summary row and closes it with Escape", async () => {
    stubSyncWithRooms(HS, [
      {
        roomId: "!r:h.example",
        myUserId: me,
        state: [
          {
            type: "m.room.name",
            sender: me,
            stateKey: "",
            content: { name: "general" },
          },
        ],
        timeline: [
          {
            type: "m.room.message",
            sender: me,
            eventId: "$root",
            content: { msgtype: "m.text", body: "the root" },
          },
          {
            type: "m.room.message",
            sender: "@bob:h.example",
            eventId: "$reply",
            content: {
              msgtype: "m.text",
              body: "a reply",
              "m.relates_to": { rel_type: "m.thread", event_id: "$root" },
            },
          },
        ],
      },
    ]);
    const user = userEvent.setup();
    render(
      <App
        config={{ homeserverUrl: HS }}
        initialRoute="/room/!r:h.example?pane=info"
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: /view thread with 1 reply/i }),
    );
    const pane = await screen.findByRole("complementary", { name: "Thread" });
    // The thread takes the pane's place.
    expect(
      screen.queryByRole("complementary", { name: "Room info" }),
    ).toBeNull();
    expect(await within(pane).findByText("a reply")).toBeInTheDocument();
    expect(
      within(pane).getByRole("textbox", { name: /message/i }),
    ).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "Thread" }),
      ).toBeNull(),
    );
  });

  it("opens the thread from ?thread=", async () => {
    stubSyncWithRooms(HS, [
      {
        roomId: "!r:h.example",
        myUserId: me,
        state: [
          {
            type: "m.room.name",
            sender: me,
            stateKey: "",
            content: { name: "general" },
          },
        ],
        timeline: [
          {
            type: "m.room.message",
            sender: me,
            eventId: "$root",
            content: { msgtype: "m.text", body: "the root" },
          },
        ],
      },
    ]);
    render(
      <App
        config={{ homeserverUrl: HS }}
        initialRoute="/room/!r:h.example?thread=$root"
      />,
    );
    const pane = await screen.findByRole("complementary", { name: "Thread" });
    expect(await within(pane).findByText("the root")).toBeInTheDocument();
  });

  it("moves between sidebar rooms with Alt+ArrowDown", async () => {
    stubSyncWithRooms(HS, [
      {
        roomId: "!a:h.example",
        myUserId: me,
        state: [
          {
            type: "m.room.name",
            sender: me,
            stateKey: "",
            content: { name: "alpha" },
          },
        ],
      },
      {
        roomId: "!b:h.example",
        myUserId: me,
        state: [
          {
            type: "m.room.name",
            sender: me,
            stateKey: "",
            content: { name: "beta" },
          },
        ],
      },
    ]);
    const user = userEvent.setup();
    render(
      <App config={{ homeserverUrl: HS }} initialRoute="/room/!a:h.example" />,
    );
    const alpha = await screen.findByRole("link", { name: /alpha/ });
    await waitFor(() => expect(alpha).toHaveAttribute("data-active", "true"));
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await waitFor(() =>
      expect(screen.getByRole("link", { name: /beta/ })).toHaveAttribute(
        "data-active",
        "true",
      ),
    );
  });
});

describe("<LoggedInView /> workforce space from runtime config", () => {
  const aliases: Record<string, string> = {
    "#dev:h.example": "!dev:h.example",
    "#ops:h.example": "!ops:h.example",
    "#eng:h.example": "!eng:h.example",
  };

  beforeEach(() => {
    relaxUnhandled();
    stubStartClient(HS);
    mswServer.use(
      http.get(
        `${HS}/_matrix/client/v3/directory/room/:alias`,
        ({ params }) => {
          const roomId = aliases[decodeURIComponent(String(params.alias))];
          return roomId
            ? HttpResponse.json({ room_id: roomId, servers: ["h.example"] })
            : HttpResponse.json(
                { errcode: "M_NOT_FOUND", error: "no alias" },
                { status: 404 },
              );
        },
      ),
      // The alias can resolve before sync has delivered the room, so the
      // client joins it; the joined room then arrives via sync.
      http.post(`${HS}/_matrix/client/v3/join/:alias`, ({ params }) =>
        HttpResponse.json({
          room_id: aliases[decodeURIComponent(String(params.alias))],
        }),
      ),
    );
    localStorage.setItem(
      "zoon:session",
      JSON.stringify({
        homeserverUrl: HS,
        accessToken: "tok",
        userId: me,
        deviceId: "DEV1",
      }),
    );
  });
  afterEach(() => {
    MatrixClientPeg.reset();
    localStorage.clear();
  });

  async function renderWith(
    workforceSpace: string | undefined,
    rooms = [
      space("!dev:h.example", "Dev"),
      space("!ops:h.example", "Ops"),
      space("!eng:h.example", "Eng"),
    ],
  ) {
    stubSyncWithRooms(HS, rooms);
    render(<App config={{ homeserverUrl: HS, workforceSpace }} />);
    await waitFor(() =>
      expect(screen.getByTestId("logged-in-view")).toBeInTheDocument(),
    );
  }

  it("defaults to #dev when workforce_space is omitted", async () => {
    await renderWith(undefined);
    await waitFor(() => expect(activeWorkspace()).toMatch(/^Dev/));
  });

  it("selects the configured space", async () => {
    await renderWith("ops");
    await waitFor(() => expect(activeWorkspace()).toMatch(/^Ops/));
  });

  it("serves different spaces from the same app with different runtime config", async () => {
    await renderWith("ops");
    await waitFor(() => expect(activeWorkspace()).toMatch(/^Ops/));
    cleanup();
    MatrixClientPeg.reset();
    localStorage.setItem(
      "zoon:session",
      JSON.stringify({
        homeserverUrl: HS,
        accessToken: "tok",
        userId: me,
        deviceId: "DEV1",
      }),
    );
    await renderWith("eng");
    await waitFor(() => expect(activeWorkspace()).toMatch(/^Eng/));
  });

  it("falls back to the sole joined space when the configured alias doesn't resolve", async () => {
    await renderWith("missing", [space("!ops:h.example", "Ops")]);
    await waitFor(() => expect(activeWorkspace()).toMatch(/^Ops/));
  });

  it("falls back to the sole joined space when the value is invalid", async () => {
    await renderWith("#ops:h.example", [space("!eng:h.example", "Eng")]);
    await waitFor(() => expect(activeWorkspace()).toMatch(/^Eng/));
  });

  it("falls back to Home when unresolved and several spaces are joined", async () => {
    await renderWith("missing");
    await waitFor(() => expect(activeWorkspace()).toBe("Home"));
  });

  it("remembers the chosen workspace across a reload", async () => {
    localStorage.setItem(`fabrium:workspace:${me}`, "!eng:h.example");
    await renderWith("ops");
    await waitFor(() => expect(activeWorkspace()).toMatch(/^Eng/));
  });

  it("does not open in the workspace another user chose on this browser", async () => {
    localStorage.setItem("fabrium:workspace:@bob:h.example", "!eng:h.example");
    await renderWith("missing");
    await waitFor(() => expect(activeWorkspace()).toBe("Home"));
  });

  it("falls back to Home when the value is invalid and several spaces are joined", async () => {
    await renderWith("a b");
    await waitFor(() => expect(activeWorkspace()).toBe("Home"));
  });
});

describe("<LoggedInView /> VM and Agents buttons", () => {
  beforeEach(() => {
    relaxUnhandled();
    stubStartClient(HS);
    localStorage.setItem(
      "zoon:session",
      JSON.stringify({
        homeserverUrl: HS,
        accessToken: "tok",
        userId: me,
        deviceId: "DEV1",
      }),
    );
    mswServer.use(
      http.post(`${HS}/_matrix/client/v3/user/:userId/openid/request_token`, () =>
        HttpResponse.json({
          access_token: "openid-tok",
          token_type: "Bearer",
          matrix_server_name: "h.example",
          expires_in: 3600,
        }),
      ),
    );
  });
  afterEach(() => {
    MatrixClientPeg.reset();
    localStorage.clear();
  });

  /** The API gives this user `role`, and lists one VM. */
  const grantAccess = (role = "admin") =>
    mswServer.use(
      http.get("/_fabrium/v1/access", () => HttpResponse.json({ user_id: me, role })),
      http.get("/_fabrium/v1/vms", () => HttpResponse.json([makeVm()])),
    );

  it.each(["vm-creator", "admin", "owner"])("shows VM and Agents to the role %s", async (role) => {
    grantAccess(role);
    render(<App config={{ homeserverUrl: HS }} />);
    expect(await screen.findByRole("button", { name: "Agents" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "VM" })).toBeInTheDocument();
  });

  it("marks only Agents current on the Agents page, and Home leaves the page", async () => {
    grantAccess("agents-manager");
    mswServer.use(
      http.get("/_fabrium/v1/agents", () => HttpResponse.json({ agents: [], vms: [], people: [] })),
    );
    const user = userEvent.setup();
    render(<App config={{ homeserverUrl: HS }} />);

    await user.click(await screen.findByRole("button", { name: "Agents" }));
    expect(await screen.findByRole("heading", { name: "Agents" })).toBeInTheDocument();
    expect(currentInRail()).toEqual(["Agents"]);

    await user.click(screen.getByRole("button", { name: "Home" }));
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Agents" })).toBeNull(),
    );
    expect(currentInRail()).toEqual(["Home"]);
  });

  it.each([
    ["admin", true],
    ["owner", true],
    ["vm-creator", false],
    ["agents-manager", false],
  ])("shows Factory to the role %s: %s", async (role, shown) => {
    grantAccess(role);
    render(<App config={{ homeserverUrl: HS }} />);
    await screen.findByRole("button", { name: "Agents" });
    expect(screen.queryByRole("button", { name: "Factory" }) !== null).toBe(shown);
  });

  it("opens the Factory page, marks only Factory current, and Home leaves the page", async () => {
    grantAccess();
    mswServer.use(
      http.get("/_fabrium/v1/factory/runs", () =>
        HttpResponse.json({ runs: [], queue: [], summary: { total: {
          finished: 0, merged: 0, blocked: 0, runs_without_usage: 0, merge_rate: null, cost_usd: 0,
          cost_per_merged_pr_usd: null, avg_time_to_merge_s: null, avg_ci_attempts: null,
          avg_review_attempts: null,
        }, repos: {} } }),
      ),
    );
    const user = userEvent.setup();
    render(<App config={{ homeserverUrl: HS }} />);

    await user.click(await screen.findByRole("button", { name: "Factory" }));
    expect(await screen.findByRole("heading", { name: "Factory" })).toBeInTheDocument();
    expect(currentInRail()).toEqual(["Factory"]);

    await user.click(screen.getByRole("button", { name: "Home" }));
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Factory" })).toBeNull(),
    );
    expect(currentInRail()).toEqual(["Home"]);
  });

  it("shows Agents and no VM to an agents-manager", async () => {
    grantAccess("agents-manager");
    render(<App config={{ homeserverUrl: HS }} />);
    expect(await screen.findByRole("button", { name: "Agents" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "VM" })).toBeNull();
  });


  it("shows the VM button when the API grants access, and opens the VM page", async () => {
    grantAccess();
    const user = userEvent.setup();
    render(<App config={{ homeserverUrl: HS }} />);

    const button = await screen.findByRole("button", { name: "VM" });
    expect(button).not.toHaveAttribute("aria-current");
    await user.click(button);

    expect(await screen.findByRole("heading", { name: "VMs" })).toBeInTheDocument();
    expect(await screen.findByRole("rowheader", { name: "lima" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "VM" })).toHaveAttribute(
      "aria-current",
      "true",
    );
  });

  it("marks only VM current on the VM page, and Home leaves the page", async () => {
    grantAccess();
    const user = userEvent.setup();
    render(<App config={{ homeserverUrl: HS }} />);

    await user.click(await screen.findByRole("button", { name: "VM" }));
    expect(await screen.findByRole("heading", { name: "VMs" })).toBeInTheDocument();
    expect(currentInRail()).toEqual(["VM"]);

    await user.click(screen.getByRole("button", { name: "Home" }));
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "VMs" })).toBeNull(),
    );
    expect(currentInRail()).toEqual(["Home"]);
  });

  it("leaves the VM page through a workspace, which becomes the current one", async () => {
    stubSyncWithRooms(HS, [
      space("!ops:h.example", "Ops"),
      space("!eng:h.example", "Eng"),
    ]);
    grantAccess();
    const user = userEvent.setup();
    render(<App config={{ homeserverUrl: HS }} />);

    await user.click(await screen.findByRole("button", { name: "VM" }));
    expect(await screen.findByRole("heading", { name: "VMs" })).toBeInTheDocument();
    expect(currentInRail()).toEqual(["VM"]);

    await user.click(await screen.findByRole("button", { name: /^Eng/ }));
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "VMs" })).toBeNull(),
    );
    expect(currentInRail()).toEqual([expect.stringMatching(/^Eng/)]);
  });

  it.each([
    ["a 403", () => HttpResponse.json({ error: "forbidden" }, { status: 403 })],
    ["a 404", () => HttpResponse.json({ error: "not found" }, { status: 404 })],
    [
      "a 200 that is not JSON",
      () =>
        new HttpResponse("<!doctype html><html></html>", {
          headers: { "content-type": "text/html" },
        }),
    ],
  ])("has no VM and no Agents button after %s", async (_, reply) => {
    let answered!: () => void;
    const done = new Promise<void>((resolve) => (answered = resolve));
    mswServer.use(
      http.get("/_fabrium/v1/access", () => {
        answered();
        return reply();
      }),
    );
    render(<App config={{ homeserverUrl: HS }} />);

    await screen.findByTestId("logged-in-view");
    await done;
    // The view reacts a few ticks after the answer; give it the time.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.getByRole("button", { name: "Home" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "VM" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Agents" })).toBeNull();
  });
});
