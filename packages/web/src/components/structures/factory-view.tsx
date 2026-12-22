import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { formatAbsoluteTime, formatDuration } from "@/lib/time";
import type {
  FactoryIssueRef,
  FactoryQueueItem,
  FactoryRun,
  FactoryRunState,
  FactoryRuns,
  FactorySummary,
} from "../../model/types";
import { FirstLoad, Notice } from "./vm-view";

const RUN_STATE_LABEL: Record<FactoryRunState, string> = {
  implementing: "Implementing",
  review: "Review",
  question: "Question",
  done: "Merged",
  blocked: "Blocked",
};
const RUN_STATE_TONE: Partial<Record<FactoryRunState, "success" | "danger">> = {
  done: "success",
  blocked: "danger",
};

const RUN_HEADERS = ["Issue", "PR", "State", "Duration", "Attempts", "Tokens", "Cost"];

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

const stateLabel = (state: FactoryRunState) =>
  RUN_STATE_LABEL[state] ?? state.charAt(0).toUpperCase() + state.slice(1);

/** The models without a price among the finished runs, which the totals count. */
const unpricedModels = (runs: FactoryRun[]) => [
  ...new Set(runs.filter((r) => r.finished_at !== null).flatMap((r) => r.unpriced_models)),
];

export type FactoryRange = "7d" | "30d" | "90d" | "all";

/** The days of each range; `null` is all time. */
export const RANGE_DAYS: Record<FactoryRange, number | null> = { "7d": 7, "30d": 30, "90d": 90, all: null };

const RANGE_OPTIONS = [
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "all", label: "All time" },
] as const satisfies readonly { value: FactoryRange; label: string }[];

/** Why the page has no runs to show: the role is too low, or the daemon has no factory configured. */
export type FactoryUnavailable = "no-access" | "not-connected";

interface FactoryViewProps {
  /** `null` until the first answer. */
  data: FactoryRuns | null;
  error: string | null;
  unavailable: FactoryUnavailable | null;
  range: FactoryRange;
  onRangeChange: (range: FactoryRange) => void;
  onRetry: () => void;
}

export function FactoryView({ data, error, unavailable, range, onRangeChange, onRetry }: FactoryViewProps) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border px-6 py-4">
        <div>
          <h1 className="font-heading text-subtitle font-medium">Factory</h1>
          <p className="text-caption1 text-text-secondary">
            A range keeps the runs that finished in it. All time also lists the open runs.
            Definitions: docs/tech/agent-factory/listener.md, "Run metrics", in the software factory.
          </p>
        </div>
        {unavailable ? null : (
          <SegmentedControl
            legend="Time range"
            options={RANGE_OPTIONS}
            value={range}
            onValueChange={onRangeChange}
            size="wide"
            testId="factory-range"
            optionTestIdPrefix="factory-range"
          />
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-6">
        {unavailable === "no-access" ? (
          <Notice title="No access">Only workspace admins and owners can see the factory.</Notice>
        ) : unavailable === "not-connected" ? (
          <Notice title="Factory not connected">
            This workspace has no software factory yet. Its runs show here once the factory is
            connected (deploy/README.md, "Factory page").
          </Notice>
        ) : data === null ? (
          <FirstLoad what="factory runs" error={error} onRetry={onRetry} />
        ) : (
          <>
            {error ? (
              <Alert tone="danger" className="mb-4">
                <p>Could not refresh the runs. {error}</p>
              </Alert>
            ) : null}
            <div className="flex flex-col gap-6">
              {data.summary.total.runs_without_usage > 0 ? (
                <Alert tone="warning">
                  <p>
                    {data.summary.total.runs_without_usage} finished runs have no usage report: their
                    tokens and cost count as zero.
                  </p>
                </Alert>
              ) : null}
              {data.summary.total.cost_usd === null ? (
                <Alert tone="warning">
                  <p>
                    The cost is unknown: no price for{" "}
                    {unpricedModels(data.runs).join(", ") || "a model of these runs"}. The cost totals
                    show {DASH} until the factory has a price.
                  </p>
                </Alert>
              ) : null}
              <Totals summary={data.summary.total} />
              {data.queue.length > 0 ? <Queue queue={data.queue} /> : null}
              {Object.keys(data.summary.repos).length > 0 ? (
                <RepoTable repos={data.summary.repos} />
              ) : null}
              {data.runs.length === 0 ? (
                <Notice title="No runs">No factory run finished in this range.</Notice>
              ) : (
                <RunTable runs={data.runs} />
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const DASH = "—";
const money = (v: number | null) => (v === null ? DASH : usd.format(v));
const percent = (v: number | null) => (v === null ? DASH : `${Math.round(v * 100)}%`);
const duration = (s: number | null) => (s === null ? DASH : formatDuration(s * 1000));
const average = (v: number | null) => (v === null ? DASH : decimal.format(v));
const attemptsText = (ci: string, review: string) => `${ci} CI · ${review} review`;

const GITHUB = "https://github.com";
const issueKey = ({ repo, issue }: FactoryIssueRef) => `${repo}#${issue}`;
const issueUrl = ({ repo, issue }: FactoryIssueRef) => `${GITHUB}/${repo}/issues/${issue}`;
const pullUrl = (repo: string, pr: number) => `${GITHUB}/${repo}/pull/${pr}`;

function Totals({ summary }: { summary: FactorySummary }) {
  const stats: [string, string][] = [
    ["Merged", `${summary.merged} of ${summary.finished} finished`],
    ["Merge rate", percent(summary.merge_rate)],
    ["Cost", money(summary.cost_usd)],
    ["Cost per merged PR", money(summary.cost_per_merged_pr_usd)],
    ["Time to merge", duration(summary.avg_time_to_merge_s)],
    ["CI attempts per merged PR", average(summary.avg_ci_attempts)],
    ["Review attempts per merged PR", average(summary.avg_review_attempts)],
  ];
  return (
    <section aria-labelledby="factory-totals">
      <h2 id="factory-totals" className="font-heading text-body1 font-medium">
        Totals
      </h2>
      <p className="mb-2 text-caption1 text-text-secondary">
        Only finished runs count. The cost of blocked runs is spread over the merged PRs.
      </p>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-card border border-surface-border-primary px-4 py-3">
            <dt className="text-caption1 text-text-secondary">{label}</dt>
            <dd className="text-body1 font-medium text-text-primary">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Queue({ queue }: { queue: FactoryQueueItem[] }) {
  return (
    <section aria-labelledby="factory-queue">
      <h2 id="factory-queue" className="mb-2 font-heading text-body1 font-medium">
        Queue
      </h2>
      <ul className="flex flex-col gap-1 text-body2">
        {queue.map((q) => (
          <li key={issueKey(q)}>
            <a href={issueUrl(q)} target="_blank" rel="noreferrer" className="font-medium hover:underline">
              {issueKey(q)}
            </a>
            <span className="text-text-secondary"> · waiting since {formatAbsoluteTime(q.queued_at * 1000)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const REPO_HEADERS = ["Repository", "Merged", "Merge rate", "Cost", "Cost per merged PR", "Time to merge", "Attempts per merged PR"];

function RepoTable({ repos }: { repos: Record<string, FactorySummary> }) {
  return (
    <DataTable label="By repository" headers={REPO_HEADERS}>
      {Object.entries(repos).map(([repo, s]) => (
        <tr key={repo} className="border-t border-surface-border-primary">
          <th scope="row" className={`${cellClass} font-medium`}>
            {repo}
          </th>
          <td className={cellClass}>
            {s.merged} of {s.finished}
          </td>
          <td className={cellClass}>{percent(s.merge_rate)}</td>
          <td className={cellClass}>{money(s.cost_usd)}</td>
          <td className={cellClass}>{money(s.cost_per_merged_pr_usd)}</td>
          <td className={cellClass}>{duration(s.avg_time_to_merge_s)}</td>
          <td className={cellClass}>
            {s.avg_ci_attempts === null
              ? DASH
              : attemptsText(average(s.avg_ci_attempts), average(s.avg_review_attempts))}
          </td>
        </tr>
      ))}
    </DataTable>
  );
}

function RunTable({ runs }: { runs: FactoryRun[] }) {
  return (
    <DataTable label="Runs" headers={RUN_HEADERS}>
      {runs.map((run) => (
        <RunRow key={issueKey(run)} run={run} />
      ))}
    </DataTable>
  );
}

const cellClass = "px-4 py-2 text-body2 text-text-primary";

function DataTable({
  label,
  headers,
  children,
}: {
  label: string;
  headers: readonly string[];
  children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto rounded-card border border-surface-border-primary">
      <table aria-label={label} className="w-full min-w-[56rem] border-collapse text-left">
        <thead className="bg-surface-secondary">
          <tr>
            {headers.map((header) => (
              <th key={header} scope="col" className="px-4 py-2 text-caption1 font-medium text-text-secondary">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function RunRow({ run }: { run: FactoryRun }) {
  return (
    <tr className="border-t border-surface-border-primary">
      <th scope="row" className={`${cellClass} font-medium`}>
        <a href={issueUrl(run)} target="_blank" rel="noreferrer" className="hover:underline">
          {issueKey(run)}
        </a>
      </th>
      <td className={cellClass}>
        {run.pr === null ? (
          <span className="text-text-tertiary">{DASH}</span>
        ) : (
          <a href={pullUrl(run.repo, run.pr)} target="_blank" rel="noreferrer" className="hover:underline">
            #{run.pr}
          </a>
        )}
      </td>
      <td className={cellClass}>
        <Badge tone={RUN_STATE_TONE[run.state] ?? "neutral"}>{stateLabel(run.state)}</Badge>
      </td>
      <td className={cellClass}>{duration(run.duration_s)}</td>
      <td className={cellClass}>{attemptsText(String(run.ci_attempts), String(run.review_attempts))}</td>
      <td className={cellClass}>
        {run.usage_reports === 0 ? (
          <span className="text-text-secondary">No usage report</span>
        ) : (
          `${compact.format(run.input_tokens)} in · ${compact.format(run.output_tokens)} out`
        )}
      </td>
      <td className={cellClass}>
        {run.cost_usd === null ? (
          <span className="text-text-secondary">Unknown: no price for {run.unpriced_models.join(", ")}</span>
        ) : (
          money(run.cost_usd)
        )}
      </td>
    </tr>
  );
}
