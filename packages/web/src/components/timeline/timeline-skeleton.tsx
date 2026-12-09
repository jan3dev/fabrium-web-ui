// Derived from Buzz (Apache-2.0, © Block, Inc.): desktop/src/features/messages/ui/TimelineSkeleton.tsx. Modified.
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const SHAPES = [
  { author: "w-28", lines: ["w-full", "w-4/5"] },
  { author: "w-24", lines: ["w-full", "w-2/3"] },
  { author: "w-32", lines: ["w-5/6"] },
  { author: "w-20", lines: ["w-full", "w-4/5"] },
];
// More rows than a screen holds: they sit on the bottom edge and the top ones are clipped.
const ROWS = Array.from({ length: 16 }, (_, i) => ({ key: i, ...SHAPES[i % SHAPES.length]! }));

/** Placeholder rows, filling the timeline, while a room's first screen of history loads. */
export function TimelineSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading messages"
      role="status"
      className="flex h-full flex-col justify-end overflow-hidden px-2 py-3"
    >
      {ROWS.map((row) => (
        <div className="mx-1 flex shrink-0 items-start gap-2.5 px-2 py-2" key={row.key}>
          <Skeleton className="size-9 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className={cn("h-3.5", row.author)} />
            {row.lines.map((width) => (
              <Skeleton className={cn("h-4", width)} key={width} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
