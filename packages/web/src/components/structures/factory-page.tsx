import { useCallback, useEffect, useRef, useState } from "react";
import { FabriumApiError, getFactoryRuns } from "../../client/fabrium-api";
import type { FactoryRuns } from "../../model/types";
import { type FactoryRange, type FactoryUnavailable, FactoryView, RANGE_DAYS } from "./factory-view";

const DAY_S = 86_400;

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The daemon checks the role first: 403 is a low role, 404 a daemon without a factory configured. */
function unavailableOf(e: unknown): FactoryUnavailable | null {
  if (!(e instanceof FabriumApiError)) return null;
  if (e.status === 403) return "no-access";
  if (e.status === 404) return "not-connected";
  return null;
}

/** `since` of a range, in Unix seconds; `undefined` for all time. */
function sinceOf(range: FactoryRange): number | undefined {
  const days = RANGE_DAYS[range];
  return days === null ? undefined : Math.floor(Date.now() / 1000) - days * DAY_S;
}

/** The /factory route: the software factory's runs and metrics, for admins and owners. */
export function FactoryRoute() {
  const [range, setRange] = useState<FactoryRange>("30d");
  const [data, setData] = useState<FactoryRuns | null>(null);
  const [error, setError] = useState<unknown>(null);
  const seqRef = useRef(0);

  // A range changed mid-request: only the newest request may update the state.
  const load = useCallback(async (r: FactoryRange) => {
    const seq = ++seqRef.current;
    try {
      const next = await getFactoryRuns(sinceOf(r));
      if (seq === seqRef.current) {
        setData(next);
        setError(null);
      }
    } catch (e) {
      if (seq === seqRef.current) setError(e);
    }
  }, []);

  useEffect(() => {
    void load(range);
  }, [load, range]);

  return (
    <FactoryView
      data={data}
      error={error ? messageOf(error) : null}
      unavailable={unavailableOf(error)}
      range={range}
      onRangeChange={(next) => {
        // SegmentedControl also reports the selected option; the effect would not re-run.
        if (next === range) return;
        // The totals of the old range must not show under the new range's label.
        setData(null);
        setError(null);
        setRange(next);
      }}
      onRetry={() => void load(range)}
    />
  );
}
