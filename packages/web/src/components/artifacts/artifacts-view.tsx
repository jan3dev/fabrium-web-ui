import { useEffect, useId, useRef, type ReactNode } from "react";
import { EllipsisIcon } from "@/components/icons";
import { Notice } from "@/components/structures/vm-view";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { Skeleton } from "@/components/ui/skeleton";
import { useNow } from "@/hooks/use-now";
import { formatRelativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { ArtifactKind, ArtifactVersion } from "@/model/types";
import { ArtifactKindIcon, artifactKindLabel } from "./artifact-card";

const NEW_KINDS: { kind: ArtifactKind; tint: string }[] = [
  { kind: "markdown", tint: "bg-accent-brand/15 text-accent-brand" },
  { kind: "slides", tint: "bg-accent-warning/15 text-accent-warning" },
  { kind: "design", tint: "bg-accent-thinking/15 text-accent-thinking" },
  { kind: "html", tint: "bg-accent-success/15 text-accent-success" },
  { kind: "whiteboard", tint: "bg-accent-danger/15 text-accent-danger" },
  { kind: "motion", tint: "bg-accent-success/15 text-accent-success" },
  { kind: "design-system", tint: "bg-accent-thinking/15 text-accent-thinking" },
  { kind: "react", tint: "bg-accent-brand/15 text-accent-brand" },
  { kind: "svg", tint: "bg-accent-warning/15 text-accent-warning" },
  { kind: "code", tint: "bg-surface-tertiary text-text-secondary" },
];

/**
 * The Artifacts page: one card per kind that starts a new job, then the artifacts in the
 * user's rooms as `children` (`ArtifactTile`s).
 */
export function ArtifactsView({
  loading,
  empty,
  onStart,
  children,
}: {
  loading: boolean;
  empty: boolean;
  onStart: (kind: ArtifactKind) => void;
  children?: ReactNode;
}) {
  const newId = useId();
  const gridId = useId();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-b border-border px-6 py-4">
        <h1 className="font-heading text-subtitle font-medium">Artifacts</h1>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto p-6">
        <section aria-labelledby={newId} className="flex flex-col gap-3">
          <h2 id={newId} className="text-body2 text-text-secondary">
            Make something new
          </h2>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-3">
            {NEW_KINDS.map(({ kind, tint }) => (
              <li key={kind}>
                <button
                  type="button"
                  data-testid="new-artifact"
                  aria-label={`New ${artifactKindLabel(kind).toLowerCase()}`}
                  onClick={() => onStart(kind)}
                  className="group flex w-full cursor-pointer flex-col gap-2 rounded-card text-left"
                >
                  <span
                    className={cn(
                      "flex aspect-[4/3] w-full items-center justify-center rounded-card transition-transform duration-(--duration-fast) group-hover:scale-[1.03] motion-reduce:transition-none",
                      tint,
                    )}
                  >
                    <ArtifactKindIcon kind={kind} className="size-7" />
                  </span>
                  <span className="px-0.5 text-body2 leading-tight text-text-primary">{artifactKindLabel(kind)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby={gridId} className="flex flex-col gap-3">
          <h2 id={gridId} className="text-body2 text-text-secondary">
            In your rooms
          </h2>
          {loading ? (
            <div role="status" aria-label="Loading artifacts" className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex flex-col gap-2">
                  <Skeleton className="aspect-[16/10] w-full rounded-card" />
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              ))}
            </div>
          ) : empty ? (
            <Notice title="No artifacts yet">
              Agents make artifacts in threads. Start one above, and it shows up here.
            </Notice>
          ) : (
            <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">{children}</ul>
          )}
        </section>
      </div>
    </div>
  );
}

/**
 * One artifact in the grid: its thumbnail (or a text excerpt, or the kind's glyph), title, and
 * kind · time · author · room. The card opens the artifact; the menu shows on hover and focus.
 * `onVisible` fires once, when the card comes near the viewport.
 */
export function ArtifactTile({
  artifact,
  roomName,
  thumbnail,
  excerpt,
  onVisible,
  onOpen,
  onOpenThread,
  onCopyLink,
  pinned = false,
  onTogglePin,
}: {
  artifact: ArtifactVersion;
  roomName: string;
  thumbnail: string | null;
  excerpt: string | null;
  onVisible?: () => void;
  onOpen: () => void;
  onOpenThread: () => void;
  onCopyLink: () => void;
  pinned?: boolean;
  onTogglePin?: () => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const visible = useRef(onVisible);
  visible.current = onVisible;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      visible.current?.();
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        visible.current?.();
        io.disconnect();
      },
      { rootMargin: "200px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const now = useNow();
  const changed = artifact.edited?.at ?? artifact.createdAt;
  const meta = [
    artifactKindLabel(artifact.kind, artifact.language),
    formatRelativeTime(changed, now),
    artifact.author.displayName,
    roomName,
  ].join(" · ");
  return (
    <li ref={ref} data-testid="artifact-tile" className="group relative flex min-w-0 flex-col gap-2">
      <div className="relative aspect-[16/10] w-full overflow-hidden rounded-card border border-surface-border-primary bg-surface-secondary transition-colors group-hover:border-surface-border-secondary">
        {thumbnail ? (
          <img src={thumbnail} alt="" draggable={false} className="size-full object-cover object-top" />
        ) : excerpt ? (
          <pre
            aria-hidden
            className={cn(
              "size-full overflow-hidden p-4 text-caption2 whitespace-pre-wrap text-text-secondary",
              artifact.kind === "code" ? "font-mono" : "font-sans",
            )}
          >
            {excerpt}
          </pre>
        ) : (
          <span className="flex size-full items-center justify-center text-text-tertiary">
            <ArtifactKindIcon kind={artifact.kind} className="size-8" />
          </span>
        )}
      </div>
      <div className="absolute top-2 right-2 z-10 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-state=open]]:opacity-100">
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <IconButton size="small" tone="neutral" icon={<EllipsisIcon />} label={`${artifact.title} actions`} tooltip={false} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onOpen}>Open</DropdownMenuItem>
            <DropdownMenuItem onSelect={onOpenThread}>Open thread</DropdownMenuItem>
            <DropdownMenuItem onSelect={onCopyLink}>Copy link</DropdownMenuItem>
            {onTogglePin ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={onTogglePin}>{pinned ? "Unpin from sidebar" : "Pin to sidebar"}</DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 cursor-pointer flex-col gap-0.5 px-0.5 text-left after:absolute after:inset-0 after:rounded-card"
      >
        <span className="truncate text-body2 font-medium text-text-primary">{artifact.title}</span>
        <span className="truncate text-caption1 text-text-secondary">
          {meta}
        </span>
      </button>
    </li>
  );
}
