import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ComponentProps } from "react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mswServer } from "../../../test/setup";
import { signInForVmApi } from "../../../test/vm-api";
import { PAYMENTS, PROJECTS, PROJECT_VM, makeVm } from "../../../test/vm-fixtures";
import { MatrixClientPeg } from "../../client/peg";
import type { Vm } from "../../model/types";
import { VmRoute } from "./vm-page";
import { VmView } from "./vm-view";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

const API = "/_fabrium/v1";

const lima = makeVm();
const kilo = makeVm({
  id: "i-0123456789abcdef1",
  name: "kilo",
  state: "stopped",
  public_ip: null,
});
const oscar = makeVm({
  id: "i-0123456789abcdef2",
  name: "oscar",
  state: "pending",
  setup: "pending",
  public_ip: null,
  agents: [],
});
const papa = makeVm({
  id: "i-0123456789abcdef3",
  name: "papa",
  state: "stopping",
});
const tango = makeVm({
  id: "i-0123456789abcdef4",
  name: "tango",
  instance_type: "c6a.large",
  sev_snp: true,
  setup: "expired",
  agents: [
    { id: "0a1b2c3d4e5f60718293a4b5c6d7e8f9", name: "echo", agent_id: "@tango.echo:example.org" },
  ],
});

const AFTER_ACTION = { start: "pending", stop: "stopping", reboot: "running" } as const;

/** A fake control plane behind the browser API. `calls` records what reached it, in order. */
function serve(initial: Vm[]) {
  const cp = {
    vms: initial,
    calls: [] as string[],
    started: [] as unknown[],
    autoStops: [] as { id: string; body: unknown }[],
    autoStarts: [] as { id: string; body: unknown }[],
  };
  mswServer.use(
    http.get(`${API}/vms`, () => {
      cp.calls.push("GET /vms");
      return HttpResponse.json(cp.vms);
    }),
    http.post(`${API}/vms/:id/:verb`, async ({ params, request }) => {
      const verb = params.verb as keyof typeof AFTER_ACTION;
      if (verb === "start") cp.started.push(await request.json().catch(() => null));
      cp.calls.push(`POST ${params.id}/${verb}`);
      cp.vms = cp.vms.map((v) =>
        v.id === params.id ? { ...v, state: AFTER_ACTION[verb] } : v,
      );
      return HttpResponse.json(
        cp.vms.find((v) => v.id === params.id),
        { status: 202 },
      );
    }),
    http.put(`${API}/vms/:id/auto-stop`, async ({ params, request }) => {
      const body = (await request.json()) as { auto_stop_hours: number };
      cp.autoStops.push({ id: params.id as string, body });
      cp.vms = cp.vms.map((v) =>
        v.id === params.id ? { ...v, auto_stop_hours: body.auto_stop_hours } : v,
      );
      return HttpResponse.json(cp.vms.find((v) => v.id === params.id));
    }),
    http.put(`${API}/vms/:id/auto-start`, async ({ params, request }) => {
      const body = (await request.json()) as { auto_start_on_mention: boolean };
      cp.autoStarts.push({ id: params.id as string, body });
      cp.vms = cp.vms.map((v) =>
        v.id === params.id ? { ...v, auto_start_on_mention: body.auto_start_on_mention } : v,
      );
      return HttpResponse.json(cp.vms.find((v) => v.id === params.id));
    }),
    http.delete(`${API}/vms/:id`, ({ params }) => {
      cp.calls.push(`DELETE ${params.id}`);
      cp.vms = cp.vms.map((v) =>
        v.id === params.id ? { ...v, state: "shutting-down" } : v,
      );
      return new HttpResponse(null, { status: 202 });
    }),
  );
  return cp;
}

function renderPage() {
  signInForVmApi();
  return render(<VmRoute />);
}

const rowOf = (name: string) =>
  screen.getByRole("rowheader", { name }).closest("tr") as HTMLElement;

type User = ReturnType<typeof userEvent.setup>;

/** Opens the actions menu of a VM, once no action of it is in flight. */
async function openMenu(user: User, vmName: string) {
  const trigger = await screen.findByRole("button", { name: `Actions for ${vmName}` });
  await waitFor(() => expect(trigger).toBeEnabled());
  await user.click(trigger);
}

/** Chooses an action in the menu of a VM. */
async function chooseAction(user: User, vmName: string, label: string) {
  await openMenu(user, vmName);
  await user.click(await screen.findByRole("menuitem", { name: label }));
}

/** The labels of the actions in the menu of a VM. Closes the menu again. */
async function actionsOf(user: User, vmName: string) {
  await openMenu(user, vmName);
  const labels = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  return labels;
}

afterEach(() => {
  vi.clearAllMocks();
  MatrixClientPeg.reset();
});

describe("<VmRoute>", () => {
  it("lists name, agents, type, state, setup, IP, and launch date", async () => {
    serve([lima, oscar]);
    renderPage();
    expect(screen.getByText("Loading VMs…")).toBeInTheDocument();

    await screen.findByRole("rowheader", { name: "lima" });
    expect(
      screen.getAllByRole("columnheader").map((h) => h.textContent),
    ).toEqual([
      "Name",
      "Agents",
      "Owner",
      "Project",
      "Type",
      "State",
      "IP",
      "Launched",
      "Actions",
    ]);

    const running = within(rowOf("lima"));
    expect(running.getByText("echo")).toBeInTheDocument();
    expect(running.getByText("t3a.medium")).toBeInTheDocument();
    expect(running.getByText("running")).toBeInTheDocument();
    expect(running.getByText("Setup delivered")).toBeInTheDocument();
    expect(running.getByText("203.0.113.10")).toBeInTheDocument();
    const launched = rowOf("lima").querySelector("time");
    expect(launched).toHaveAttribute("datetime", "2026-10-26T19:00:00Z");
    expect(launched).toHaveTextContent("2026");

    const starting = within(rowOf("oscar"));
    expect(starting.getByText("pending")).toBeInTheDocument();
    expect(starting.getByText("Setup pending")).toBeInTheDocument();
    expect(starting.getByText("No agents")).toBeInTheDocument();
    expect(starting.getByText("None")).toBeInTheDocument(); // no IP
  });

  it("has no New VM button", async () => {
    serve([lima]);
    renderPage();
    await screen.findByRole("rowheader", { name: "lima" });
    expect(screen.queryByRole("button", { name: /new vm/i })).toBeNull();
  });

  it("lists the agents of each VM by name", async () => {
    serve([
      makeVm({
        agents: [
          { id: "5f0c2d7a9b3e4c1d8a6f0e2b4c6d8a0f", name: "echo", agent_id: "@lima.echo:example.org" },
          { id: "6a1d3e8b0c4f5d2e9b7a1f3c5e7d9b1a", name: "reviewer", agent_id: "@lima.reviewer:example.org" },
        ],
      }),
    ]);
    renderPage();
    await screen.findByRole("rowheader", { name: "lima" });

    const agents = within(within(rowOf("lima")).getByRole("list")).getAllByRole("listitem");
    expect(agents.map((a) => a.textContent)).toEqual(["echo", "reviewer"]);
    expect(agents.map((a) => a.getAttribute("title"))).toEqual([
      "@lima.echo:example.org",
      "@lima.reviewer:example.org",
    ]);
  });

  it("shows No agents for a VM without agents", async () => {
    serve([oscar]);
    renderPage();
    await screen.findByRole("rowheader", { name: "oscar" });
    expect(within(rowOf("oscar")).getByText("No agents")).toBeInTheDocument();
    expect(within(rowOf("oscar")).queryByRole("list")).toBeNull();
  });

  it("marks only SEV-SNP types as Confidential, and flags an expired setup", async () => {
    serve([lima, tango]);
    renderPage();
    await screen.findByRole("rowheader", { name: "tango" });

    expect(within(rowOf("tango")).getByText("Confidential")).toBeInTheDocument();
    expect(
      within(rowOf("tango")).getByText(/Setup expired\. Delete this VM/),
    ).toBeInTheDocument();
    expect(within(rowOf("lima")).queryByText("Confidential")).toBeNull();
  });

  // The fixtures are seen by an admin: can.set_project offers Move to project.
  it.each([
    ["kilo", "stopped", ["Start", "Update credentials", "Move to project", "Delete"]],
    ["lima", "running", ["Stop", "Reboot", "Update credentials", "Move to project", "Delete"]],
    ["oscar", "pending", ["Update credentials", "Move to project", "Delete"]],
    ["papa", "stopping", ["Update credentials", "Move to project", "Delete"]],
  ])("offers actions by state: %s is %s", async (name, _state, labels) => {
    serve([kilo, lima, oscar, papa]);
    const user = userEvent.setup();
    renderPage();
    expect(await actionsOf(user, name)).toEqual(labels);
  });

  it("runs an action, then shows the new state", async () => {
    const cp = serve([lima]);
    const user = userEvent.setup();
    renderPage();

    await chooseAction(user, "lima", "Stop");

    await waitFor(() =>
      expect(within(rowOf("lima")).getByText("stopping")).toBeInTheDocument(),
    );
    expect(cp.calls).toEqual(["GET /vms", `POST ${lima.id}/stop`, "GET /vms"]);
    expect(await actionsOf(user, "lima")).toEqual([
      "Update credentials",
      "Move to project",
      "Delete",
    ]);
  });

  it("has no per-action buttons in the row", async () => {
    serve([lima]);
    renderPage();
    await screen.findByRole("rowheader", { name: "lima" });
    expect(
      within(rowOf("lima")).queryByRole("button", { name: /^(Stop|Reboot|Delete) lima$/ }),
    ).toBeNull();
  });

  it("replaces a VM with new credentials", async () => {
    const cp = serve([lima]);
    let sent: unknown;
    mswServer.use(
      http.post(`${API}/vms/:id/recreate`, async ({ params, request }) => {
        sent = await request.json();
        cp.calls.push(`POST ${params.id}/recreate`);
        const fresh = makeVm({ id: "i-0123456789abcdef8", state: "pending", setup: "pending" });
        cp.vms = [{ ...lima, state: "shutting-down", agents: [] }, fresh];
        return HttpResponse.json(fresh, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    renderPage();

    await chooseAction(user, "lima", "Update credentials");
    const dialog = await screen.findByRole("dialog", { name: "Update the credentials of lima" });
    expect(cp.calls).toEqual(["GET /vms"]);
    await user.type(within(dialog).getByLabelText("Haven API key"), "hk-2");
    await user.type(within(dialog).getByLabelText("GitHub token"), "gh-2");
    await user.click(within(dialog).getByRole("button", { name: "Replace VM" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toStrictEqual({ haven_api_key: "hk-2", github_token: "gh-2" });
    await waitFor(() =>
      expect(cp.calls).toEqual(["GET /vms", `POST ${lima.id}/recreate`, "GET /vms"]),
    );
    expect(await screen.findByText("shutting-down")).toBeInTheDocument();
  });

  describe("Start dialog", () => {
    const startDialog = () => screen.findByRole("dialog", { name: "Start kilo?" });
    const hoursIn = (dialog: HTMLElement) =>
      within(dialog).getByLabelText(/auto-stop after \(hours\)/i);

    it("asks for the hours, prefilled with 12 when the VM has none", async () => {
      const cp = serve([kilo]);
      const user = userEvent.setup();
      renderPage();

      await chooseAction(user, "kilo", "Start");
      const dialog = await startDialog();
      expect(hoursIn(dialog)).toHaveValue(12);
      expect(cp.calls).toEqual(["GET /vms"]);

      await user.clear(hoursIn(dialog));
      await user.type(hoursIn(dialog), "5");
      await user.click(within(dialog).getByRole("button", { name: "Start" }));

      await waitFor(() =>
        expect(within(rowOf("kilo")).getByText("pending")).toBeInTheDocument(),
      );
      expect(cp.calls).toEqual(["GET /vms", `POST ${kilo.id}/start`, "GET /vms"]);
      expect(cp.started).toEqual([{ auto_stop_hours: 5 }]);
    });

    it("prefills the current value of the VM", async () => {
      serve([{ ...kilo, auto_stop_hours: 36 }]);
      const user = userEvent.setup();
      renderPage();

      await chooseAction(user, "kilo", "Start");
      expect(hoursIn(await startDialog())).toHaveValue(36);
    });

    it("calls nothing on Cancel", async () => {
      const cp = serve([kilo]);
      const user = userEvent.setup();
      renderPage();

      await chooseAction(user, "kilo", "Start");
      const dialog = await startDialog();
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(cp.calls).toEqual(["GET /vms"]);
    });

    it("disables Start for hours outside 1 to 168", async () => {
      serve([kilo]);
      const user = userEvent.setup();
      renderPage();

      await chooseAction(user, "kilo", "Start");
      const dialog = await startDialog();
      await user.clear(hoursIn(dialog));
      await user.type(hoursIn(dialog), "169");
      expect(within(dialog).getByRole("button", { name: "Start" })).toBeDisabled();
    });
  });

  it("disables the actions of a VM with an action in flight", async () => {
    serve([lima]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    mswServer.use(
      http.post(`${API}/vms/:id/reboot`, async () => {
        await gate;
        return HttpResponse.json(lima, { status: 202 });
      }),
    );
    const user = userEvent.setup();
    renderPage();

    await chooseAction(user, "lima", "Reboot");
    const trigger = screen.getByRole("button", { name: "Actions for lima" });
    await waitFor(() => expect(trigger).toBeDisabled());
    // The auto-stop control waits too.
    for (const button of within(rowOf("lima")).getAllByRole("button")) {
      expect(button).toBeDisabled();
    }

    release();
    await waitFor(() => expect(trigger).toBeEnabled());
  });

  it("asks before deleting a VM", async () => {
    const cp = serve([lima]);
    const user = userEvent.setup();
    renderPage();

    await chooseAction(user, "lima", "Delete");
    const dialog = await screen.findByRole("alertdialog", { name: "Delete lima?" });
    expect(cp.calls).toEqual(["GET /vms"]);

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(cp.calls).toEqual(["GET /vms"]);

    await chooseAction(user, "lima", "Delete");
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Delete",
      }),
    );
    await waitFor(() =>
      expect(within(rowOf("lima")).getByText("shutting-down")).toBeInTheDocument(),
    );
    expect(cp.calls).toEqual(["GET /vms", `DELETE ${lima.id}`, "GET /vms"]);
  });

  it("shows a toast when an action fails, then refreshes the list", async () => {
    const cp = serve([lima]);
    mswServer.use(
      http.post(`${API}/vms/:id/stop`, () =>
        HttpResponse.json({ error: "vm is stopped" }, { status: 409 }),
      ),
    );
    const user = userEvent.setup();
    renderPage();

    await chooseAction(user, "lima", "Stop");

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringMatching(/stop lima.*vm is stopped/i),
      ),
    );
    await waitFor(() => expect(cp.calls).toEqual(["GET /vms", "GET /vms"]));
    expect(screen.getByRole("button", { name: "Actions for lima" })).toBeEnabled();
  });

  it.each([403, 404])("shows the no-access state on %i", async (status) => {
    mswServer.use(
      http.get(`${API}/vms`, () =>
        HttpResponse.json({ error: "forbidden" }, { status }),
      ),
    );
    renderPage();

    expect(await screen.findByText("No access")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: /new vm/i })).toBeNull();
  });

  it.each([
    [
      "an error answer",
      () => HttpResponse.json({ error: "control plane unreachable" }, { status: 502 }),
      /control plane unreachable/,
    ],
    [
      "a 200 that is not JSON",
      () =>
        new HttpResponse("<!doctype html><html></html>", {
          headers: { "content-type": "text/html" },
        }),
      /unexpected response/i,
    ],
  ])("shows an error, and Retry loads again, after %s", async (_, failing, message) => {
    mswServer.use(http.get(`${API}/vms`, failing));
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.queryByRole("table")).toBeNull();

    serve([lima]);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("rowheader", { name: "lima" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("an empty list points to the Agents page", async () => {
    serve([]);
    renderPage();
    expect(await screen.findByText("No VMs yet")).toBeInTheDocument();
    expect(
      screen.getByText("Create one from an agent on the Agents page."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("<VmView>", () => {
  const view = (over: Partial<ComponentProps<typeof VmView>> = {}) => (
    <VmView
      vms={[lima]}
      error={null}
      noAccess={false}
      busyIds={new Set()}
      onAction={() => {}}
      onSetAutoStop={() => {}}
      onSetAutoStart={() => {}}
      onRetry={() => {}}
      {...over}
    />
  );

  it("closes the delete confirmation when the VM leaves the list", async () => {
    const onAction = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(view({ onAction }));
    await chooseAction(user, "lima", "Delete");
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();

    rerender(view({ vms: [], onAction }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    // The same VM coming back must not bring the stale confirmation with it.
    rerender(view({ vms: [lima], onAction }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onAction).not.toHaveBeenCalled();
  });

  it("disables only the menu of a VM with an action in flight", () => {
    render(view({ vms: [lima, kilo], busyIds: new Set([lima.id]) }));
    expect(screen.getByRole("button", { name: "Actions for lima" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Actions for kilo" })).toBeEnabled();
  });

  it("returns the focus to the trigger after Cancel in the delete dialog", async () => {
    const user = userEvent.setup();
    render(view({ vms: [lima, kilo] }));
    await chooseAction(user, "lima", "Delete");
    const dialog = await screen.findByRole("alertdialog", { name: "Delete lima?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Actions for lima" })).toHaveFocus(),
    );
  });

  it("keeps the list and shows an error when a refresh fails", () => {
    render(view({ error: "control plane unreachable" }));
    expect(screen.getByRole("rowheader", { name: "lima" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("control plane unreachable");
  });

  it("shows a launch time it cannot parse as it is", () => {
    render(view({ vms: [makeVm({ launched_at: "yesterday" })] }));
    expect(screen.getByText("yesterday")).toBeInTheDocument();
  });
});

describe("auto-stop and owner", () => {
  const juliet = makeVm({
    id: "i-0123456789abcdef5",
    name: "juliet",
    state: "stopped",
    auto_stop_hours: 8,
    creator: null,
    registered: false,
  });

  it("shows the owner next to the agent, or Unknown", async () => {
    serve([lima, juliet]);
    renderPage();
    await screen.findByRole("rowheader", { name: "lima" });
    expect(within(rowOf("lima")).getByText("@ann:example.org")).toBeInTheDocument();
    expect(within(rowOf("juliet")).getByText("Unknown")).toBeInTheDocument();
  });

  it("sets the auto-stop hours of a VM", async () => {
    const cp = serve([makeVm({ auto_stop_hours: 12 })]);
    const user = userEvent.setup();
    renderPage();
    const hours = await screen.findByLabelText("Auto-stop hours of lima");
    const set = screen.getByRole("button", { name: "Set auto-stop of lima" });
    expect(hours).toHaveValue(12);
    expect(set).toBeDisabled(); // nothing changed yet

    await user.clear(hours);
    await user.type(hours, "3");
    await user.click(set);

    await waitFor(() =>
      expect(cp.autoStops).toEqual([{ id: lima.id, body: { auto_stop_hours: 3 } }]),
    );
    await waitFor(() => expect(screen.getByLabelText("Auto-stop hours of lima")).toHaveValue(3));
  });

  it("turns auto-start on mention on and off", async () => {
    const cp = serve([makeVm({ auto_start_on_mention: false })]);
    const user = userEvent.setup();
    renderPage();
    const toggle = await screen.findByRole("checkbox", { name: "Auto-start on mention of lima" });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    await waitFor(() =>
      expect(cp.autoStarts).toEqual([{ id: lima.id, body: { auto_start_on_mention: true } }]),
    );
    await waitFor(() => expect(toggle).toBeChecked());
    await user.click(toggle);
    await waitFor(() =>
      expect(cp.autoStarts.at(-1)).toEqual({ id: lima.id, body: { auto_start_on_mention: false } }),
    );
  });

  it("disables Set for hours outside 1 to 168", async () => {
    serve([makeVm({ auto_stop_hours: 12 })]);
    const user = userEvent.setup();
    renderPage();
    const hours = await screen.findByLabelText("Auto-stop hours of lima");
    const set = screen.getByRole("button", { name: "Set auto-stop of lima" });
    for (const value of ["0", "169", "2.5"]) {
      await user.clear(hours);
      await user.type(hours, value);
      expect(set, value).toBeDisabled();
    }
  });

  it("shows the hours of a VM from before the registry, and starts it without hours", async () => {
    const cp = serve([juliet]);
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("rowheader", { name: "juliet" });
    expect(within(rowOf("juliet")).getByText("Auto-stop 8 hs")).toBeInTheDocument();
    expect(screen.queryByLabelText("Auto-stop hours of juliet")).toBeNull();

    await chooseAction(user, "juliet", "Start");
    const dialog = await screen.findByRole("dialog", { name: "Start juliet?" });
    expect(within(dialog).queryByLabelText(/auto-stop after/i)).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(cp.calls).toContain(`POST ${juliet.id}/start`));
    expect(cp.started).toEqual([null]);
  });
});

describe("projects", () => {
  /** `GET /projects`: answers `list`, and counts its requests. */
  function serveProjects() {
    const api = { list: { projects: PROJECTS, can: { manage: true } }, gets: 0 };
    mswServer.use(
      http.get(`${API}/projects`, () => {
        api.gets++;
        return HttpResponse.json(api.list);
      }),
    );
    return api;
  }

  it("shows the Project column, and Project in the Owner column of a project VM", async () => {
    serve([lima, PROJECT_VM]);
    renderPage();
    await screen.findByRole("rowheader", { name: "kilo" });
    // The cells after the Agents cell: Owner, then Project.
    const cells = (name: string) =>
      within(rowOf(name))
        .getAllByRole("cell")
        .slice(1, 3)
        .map((c) => c.textContent);
    expect(cells("kilo")).toEqual(["Project", "Payments"]);
    expect(cells("lima")).toEqual(["@ann:example.org", ""]);
  });

  it("moves a VM to a project and refreshes the list", async () => {
    const cp = serve([lima]);
    serveProjects();
    mswServer.use(
      http.put(`${API}/vms/:id/owner`, async ({ params, request }) => {
        cp.calls.push(`PUT ${params.id}/owner ${await request.text()}`);
        cp.vms = [{ ...lima, project_id: PAYMENTS.id, project: PAYMENTS.name }];
        return HttpResponse.json(cp.vms[0]);
      }),
    );
    const user = userEvent.setup();
    renderPage();

    await chooseAction(user, "lima", "Move to project");
    const dialog = await screen.findByRole("dialog", { name: "Move lima to a project" });
    const field = within(dialog).getByRole("combobox", { name: "Project" });
    await waitFor(() => expect(field).toBeEnabled());
    await user.click(field);
    await user.click(await screen.findByRole("option", { name: "Payments" }));
    await user.click(within(dialog).getByRole("button", { name: "Move VM" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(cp.calls).toEqual([
        "GET /vms",
        `PUT ${lima.id}/owner {"project_id":"${PAYMENTS.id}"}`,
        "GET /vms",
      ]),
    );
    expect(await within(rowOf("lima")).findByText("Payments")).toBeInTheDocument();
  });

  it("loads the projects again after unknown project", async () => {
    serve([lima]);
    const projects = serveProjects();
    mswServer.use(
      http.put(`${API}/vms/:id/owner`, () => {
        projects.list = { projects: [PAYMENTS], can: { manage: true } };
        return HttpResponse.json({ error: "unknown project" }, { status: 400 });
      }),
    );
    const user = userEvent.setup();
    renderPage();

    await chooseAction(user, "lima", "Move to project");
    const dialog = await screen.findByRole("dialog", { name: "Move lima to a project" });
    const field = within(dialog).getByRole("combobox", { name: "Project" });
    await waitFor(() => expect(field).toBeEnabled());
    const before = projects.gets;
    await user.click(field);
    await user.click(await screen.findByRole("option", { name: "Marketing" }));
    await user.click(within(dialog).getByRole("button", { name: "Move VM" }));

    await waitFor(() =>
      expect(field).toHaveAccessibleDescription("That project no longer exists. Pick another one."),
    );
    expect(projects.gets).toBe(before + 1);
    expect(within(dialog).getByRole("button", { name: "Move VM" })).toBeDisabled();
  });

  it("returns the focus to the menu trigger after Cancel in Move to project", async () => {
    serve([lima]);
    serveProjects();
    const user = userEvent.setup();
    renderPage();

    await chooseAction(user, "lima", "Move to project");
    const dialog = await screen.findByRole("dialog", { name: "Move lima to a project" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Actions for lima" })).toHaveFocus(),
    );
  });
});
