import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mswServer } from "../../../test/setup";
import { signInForVmApi } from "../../../test/vm-api";
import { MatrixClientPeg } from "../../client/peg";
import type { FactoryRun, FactoryRuns, FactorySummary } from "../../model/types";
import { FactoryRoute } from "./factory-page";

const API = "/_fabrium/v1";

const run = (over: Partial<FactoryRun> = {}): FactoryRun => ({
  repo: "acme/sandbox",
  issue: 3,
  state: "done",
  branch: "factory/3",
  pr: 30,
  ci_attempts: 1,
  review_attempts: 2,
  task_thread: null,
  review_thread: null,
  budget_ends_at: null,
  created_at: 1_766_300_000,
  updated_at: 1_766_303_000,
  finished_at: 1_766_303_000,
  duration_s: 3_900,
  usage_reports: 2,
  input_tokens: 1_200_000,
  output_tokens: 34_000,
  cost_usd: 4.11,
  unpriced_models: [],
  ...over,
});

const summary = (over: Partial<FactorySummary> = {}): FactorySummary => ({
  finished: 0,
  merged: 0,
  blocked: 0,
  runs_without_usage: 0,
  merge_rate: null,
  cost_usd: 0,
  cost_per_merged_pr_usd: null,
  avg_time_to_merge_s: null,
  avg_ci_attempts: null,
  avg_review_attempts: null,
  ...over,
});

/** The daemon's factory route, answering `body`. `queries` records each query string. */
function serve(body: FactoryRuns | ((url: URL) => Response)) {
  const queries: string[] = [];
  mswServer.use(
    http.get(`${API}/factory/runs`, ({ request }) => {
      const url = new URL(request.url);
      queries.push(url.search);
      return typeof body === "function" ? body(url) : HttpResponse.json(body);
    }),
  );
  return { queries };
}

const runs = (list: FactoryRun[], over: Partial<FactoryRuns> = {}): FactoryRuns => ({
  runs: list,
  queue: [],
  summary: { total: summary(), repos: {} },
  ...over,
});

function renderPage() {
  signInForVmApi();
  return render(<FactoryRoute />);
}

const rowOf = (name: string) =>
  screen.getByRole("rowheader", { name }).closest("tr") as HTMLElement;

afterEach(() => {
  MatrixClientPeg.reset();
});

describe("<FactoryRoute>", () => {
  it("lists each run with repo, issue, PR, state, duration, attempts, tokens, and cost", async () => {
    serve(runs([run()]));
    renderPage();

    await screen.findByRole("rowheader", { name: "acme/sandbox#3" });
    const row = within(rowOf("acme/sandbox#3"));
    expect(row.getByRole("link", { name: "acme/sandbox#3" })).toHaveAttribute(
      "href",
      "https://github.com/acme/sandbox/issues/3",
    );
    expect(row.getByRole("link", { name: "#30" })).toHaveAttribute(
      "href",
      "https://github.com/acme/sandbox/pull/30",
    );
    expect(row.getByText("Merged")).toBeInTheDocument();
    expect(row.getByText("1h 5m")).toBeInTheDocument();
    expect(row.getByText("1 CI · 2 review")).toBeInTheDocument();
    expect(row.getByText("1.2M in · 34K out")).toBeInTheDocument();
    expect(row.getByText("$4.11")).toBeInTheDocument();
  });

  it("shows the totals: merged runs, merge rate, cost, time to merge, and attempts", async () => {
    serve(
      runs([run()], {
        summary: {
          total: summary({
            finished: 3,
            merged: 2,
            blocked: 1,
            merge_rate: 2 / 3,
            cost_usd: 10,
            cost_per_merged_pr_usd: 5,
            avg_time_to_merge_s: 200,
            avg_ci_attempts: 2,
            avg_review_attempts: 0.5,
          }),
          repos: {},
        },
      }),
    );
    renderPage();

    const totals = await screen.findByRole("region", { name: "Totals" });
    expect(statOf(totals, "Merged")).toBe("2 of 3 finished");
    expect(statOf(totals, "Merge rate")).toBe("67%");
    expect(statOf(totals, "Cost")).toBe("$10.00");
    expect(statOf(totals, "Cost per merged PR")).toBe("$5.00");
    expect(statOf(totals, "Time to merge")).toBe("3m 20s");
    expect(statOf(totals, "CI attempts per merged PR")).toBe("2");
    expect(statOf(totals, "Review attempts per merged PR")).toBe("0.5");
  });

  it("shows a dash for a total that has no value yet", async () => {
    serve(runs([]));
    renderPage();

    const totals = await screen.findByRole("region", { name: "Totals" });
    expect(statOf(totals, "Merge rate")).toBe("—");
    expect(statOf(totals, "Cost per merged PR")).toBe("—");
    expect(statOf(totals, "Time to merge")).toBe("—");
  });

  it("shows the totals of each repository", async () => {
    serve(
      runs([run()], {
        summary: {
          total: summary(),
          repos: {
            "acme/other": summary({ finished: 1, merged: 1, merge_rate: 1, cost_usd: 1, cost_per_merged_pr_usd: 1 }),
            "acme/sandbox": summary({
              finished: 4,
              merged: 1,
              blocked: 3,
              merge_rate: 0.25,
              cost_usd: 12,
              cost_per_merged_pr_usd: 12,
              avg_time_to_merge_s: 5_400,
              avg_ci_attempts: 3,
              avg_review_attempts: 1,
            }),
          },
        },
      }),
    );
    renderPage();

    const byRepo = await screen.findByRole("table", { name: "By repository" });
    const row = within(within(byRepo).getByRole("rowheader", { name: "acme/sandbox" }).closest("tr")!);
    expect(row.getByText("1 of 4")).toBeInTheDocument();
    expect(row.getByText("25%")).toBeInTheDocument();
    expect(row.getAllByText("$12.00")).toHaveLength(2);
    expect(row.getByText("1h 30m")).toBeInTheDocument();
    expect(row.getByText("3 CI · 1 review")).toBeInTheDocument();
    expect(within(byRepo).getByRole("rowheader", { name: "acme/other" })).toBeInTheDocument();
  });
});

describe("<FactoryRoute> queue and definitions", () => {
  it("lists the issues that wait in the queue, oldest first as the factory sends them", async () => {
    serve(
      runs([run()], {
        queue: [
          { repo: "acme/sandbox", issue: 5, queued_at: 1_766_390_000 },
          { repo: "acme/other", issue: 9, queued_at: 1_766_395_000 },
        ],
      }),
    );
    renderPage();

    const queue = await screen.findByRole("region", { name: "Queue" });
    const links = within(queue).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(["acme/sandbox#5", "acme/other#9"]);
    expect(links[0]).toHaveAttribute("href", "https://github.com/acme/sandbox/issues/5");
  });

  it("has no queue section while the queue is empty", async () => {
    serve(runs([run()]));
    renderPage();

    await screen.findByRole("region", { name: "Totals" });
    expect(screen.queryByRole("region", { name: "Queue" })).toBeNull();
  });

  it("says how the totals count and where the metric definitions are", async () => {
    serve(runs([]));
    renderPage();

    const totals = await screen.findByRole("region", { name: "Totals" });
    expect(
      within(totals).getByText(
        "Only finished runs count. The cost of blocked runs is spread over the merged PRs.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Definitions: docs\/tech\/agent-factory\/listener\.md, "Run metrics", in the software factory\./),
    ).toBeInTheDocument();
  });
});

describe("<FactoryRoute> gaps in the cost", () => {
  it("names the models without a price when the cost of a run is unknown", async () => {
    serve(runs([run({ cost_usd: null, unpriced_models: ["mystery", "other"] })]));
    renderPage();

    await screen.findByRole("rowheader", { name: "acme/sandbox#3" });
    expect(within(rowOf("acme/sandbox#3")).getByText("Unknown: no price for mystery, other")).toBeInTheDocument();
  });

  it("explains an unknown total cost with the finished runs' unpriced models", async () => {
    serve(
      runs(
        [
          run({ cost_usd: null, unpriced_models: ["mystery"] }),
          run({ issue: 4, cost_usd: null, unpriced_models: ["mystery", "other"] }),
          run({ issue: 5, state: "review", finished_at: null, cost_usd: null, unpriced_models: ["open"] }),
        ],
        { summary: { total: summary({ finished: 2, merged: 2, cost_usd: null }), repos: {} } },
      ),
    );
    renderPage();

    expect(
      await screen.findByText(
        "The cost is unknown: no price for mystery, other. The cost totals show — until the factory has a price.",
      ),
    ).toBeInTheDocument();
  });

  it("marks a run without a usage report", async () => {
    serve(runs([run({ usage_reports: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0 })]));
    renderPage();

    await screen.findByRole("rowheader", { name: "acme/sandbox#3" });
    expect(within(rowOf("acme/sandbox#3")).getByText("No usage report")).toBeInTheDocument();
  });

  it("warns when finished runs have no usage report", async () => {
    serve(runs([run()], { summary: { total: summary({ finished: 3, runs_without_usage: 2 }), repos: {} } }));
    renderPage();

    expect(
      await screen.findByText("2 finished runs have no usage report: their tokens and cost count as zero."),
    ).toBeInTheDocument();
  });
});

describe("<FactoryRoute> without data", () => {
  it("shows No access on a 403, without a range control", async () => {
    serve(() => HttpResponse.json({ error: "forbidden" }, { status: 403 }));
    renderPage();

    expect(await screen.findByRole("heading", { name: "No access" })).toBeInTheDocument();
    expect(screen.getByText("Only workspace admins and owners can see the factory.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "30 days" })).toBeNull();
  });

  it("says the factory is not connected on a 404, without a range control", async () => {
    serve(() => HttpResponse.json({ error: "the factory is not configured" }, { status: 404 }));
    renderPage();

    expect(await screen.findByRole("heading", { name: "Factory not connected" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "No access" })).toBeNull();
    expect(screen.queryByRole("button", { name: "30 days" })).toBeNull();
  });

  it("says when no run finished in the range", async () => {
    serve(runs([]));
    renderPage();

    expect(await screen.findByRole("heading", { name: "No runs" })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Runs" })).toBeNull();
  });
});

describe("<FactoryRoute> time range", () => {
  const NOW_S = 1_766_400_000;
  const DAY_S = 86_400;

  afterEach(() => vi.restoreAllMocks());

  it("asks for the runs finished in the last 30 days first, then for the range chosen", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW_S * 1000);
    const { queries } = serve(runs([]));
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("region", { name: "Totals" });
    expect(queries).toEqual([`?since=${NOW_S - 30 * DAY_S}`]);
    expect(screen.getByRole("button", { name: "30 days" })).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "7 days" }));
    await waitFor(() => expect(queries).toHaveLength(2));
    expect(queries[1]).toBe(`?since=${NOW_S - 7 * DAY_S}`);

    await user.click(screen.getByRole("button", { name: "All time" }));
    await waitFor(() => expect(queries).toHaveLength(3));
    expect(queries[2]).toBe("");
  });

  it("hides the numbers of the old range while the new range loads", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const { queries } = serve(runs([run()]));
    mswServer.use(
      http.get(`${API}/factory/runs`, async ({ request }) => {
        queries.push(new URL(request.url).search);
        if (queries.length > 1) await held;
        return HttpResponse.json(runs([run()]));
      }),
    );
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("region", { name: "Totals" });
    await user.click(screen.getByRole("button", { name: "7 days" }));

    expect(await screen.findByText("Loading factory runs…")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Totals" })).toBeNull();
    release();
    expect(await screen.findByRole("region", { name: "Totals" })).toBeInTheDocument();
  });

  it("keeps the numbers when the selected range is clicked again", async () => {
    const { queries } = serve(runs([run()]));
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("region", { name: "Totals" });
    await user.click(screen.getByRole("button", { name: "30 days" }));

    expect(screen.getByRole("region", { name: "Totals" })).toBeInTheDocument();
    expect(screen.queryByText("Loading factory runs…")).toBeNull();
    expect(queries).toHaveLength(1);
  });
});

/** The value of the statistic `label` in `region`. */
function statOf(region: HTMLElement, label: string): string | null {
  const term = within(region).getByText(label, { selector: "dt" });
  return term.nextElementSibling?.textContent ?? null;
}
