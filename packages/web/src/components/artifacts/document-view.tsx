import { type Editor, EditorContent } from "@tiptap/react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { CommentIcon, LinkIcon, SendIcon } from "@/components/icons";
import { MessageInput, type MessageInputHandle } from "@/components/rooms/message-input";
import { FormattedMessageBody } from "@/components/timeline/formatted-message-body";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import {
  documentHtml,
  type DocumentHeading,
  findHeading,
  headingSlug,
  readHeadings,
  slugOfHeading,
} from "@/lib/artifacts/document";
import type { ArtifactRefTarget } from "@/lib/artifacts/refs";
import { cn } from "@/lib/utils";
import { clip, sectionOf } from "./artifact-text-view";
import { DocumentToolbar } from "./document-editor";

type TextTarget = Extract<ArtifactRefTarget, { kind: "text" }>;
/** Sends a comment; false when it was not sent. */
type SendComment = (
  target: TextTarget,
  comment: { body: string; mentionUserIds: string[] },
  toFabrium: boolean,
) => Promise<boolean>;

const sameHeadings = (a: readonly DocumentHeading[], b: readonly DocumentHeading[]) =>
  a.length === b.length && a.every((h, i) => h.slug === b[i]!.slug && h.level === b[i]!.level && h.text === b[i]!.text);

export function scrollToHeading(root: HTMLElement, slug: string): boolean {
  const el = findHeading(root, slug);
  // The app's reduced-motion rule turns CSS smooth scrolling off, not the one asked for here.
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  el?.scrollIntoView?.({ behavior: still ? "auto" : "smooth", block: "start" });
  return el !== undefined;
}

/**
 * A document in the page: its text (the editor's when `editor` is given), a table of contents
 * on the left, a link on each heading, and a comment button over selected text.
 */
export function DocumentView({
  text,
  roomId,
  workforceSpaceId = null,
  editor = null,
  section = null,
  sectionHref,
  onSection,
  onCopySection,
  onComment,
  fabrium = false,
}: {
  text: string;
  roomId: string;
  /** Its agents come first in the comment's `@` suggestions. */
  workforceSpaceId?: string | null;
  editor?: Editor | null;
  /** The slug of the heading the link points at: scrolled to once it shows. */
  section?: string | null;
  /** Absent when the document has no address yet. */
  sectionHref?: (slug: string) => string;
  onSection?: (slug: string) => void;
  onCopySection?: (slug: string) => void;
  /** Absent for a viewer who cannot comment. */
  onComment?: SendComment;
  /** An agent is here to send a comment to. */
  fabrium?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const html = useMemo(() => (editor ? "" : documentHtml(text)), [editor, text]);
  const [headings, setHeadings] = useState<DocumentHeading[]>([]);
  const shown = useRef<string | null>(null);
  const [linked, setLinked] = useState<{ slug: string; top: number; left: number } | null>(null);

  // Read from what is on screen, so the list and the links hold for the editor and the plain view alike.
  useEffect(() => {
    const readPage = () => {
      if (!root.current) return;
      const next = readHeadings(root.current);
      setHeadings((prev) => (sameHeadings(prev, next) ? prev : next));
      setLinked(null);
      if (section && shown.current !== section && !scrollToHeading(root.current, section)) return;
      shown.current = section;
    };
    readPage();
    if (!editor) return;
    // Text from outside reaches the editor after this effect ran for it.
    const onTransaction = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (transaction.docChanged) readPage();
    };
    editor.on("transaction", onTransaction);
    return () => void editor.off("transaction", onTransaction);
  }, [text, editor, section]);

  function goTo(slug: string) {
    if (!root.current) return;
    scrollToHeading(root.current, slug);
    shown.current = slug;
    onSection?.(slug);
  }

  return (
    <div className="relative h-full min-h-0">
      <TableOfContents headings={headings} href={sectionHref} onSelect={goTo} />
      <div
        ref={root}
        data-testid="artifact-markdown"
        // Paint containment keeps `position: fixed` agent markup inside the view.
        className="relative h-full overflow-auto bg-background contain-paint"
        // A link inside the document (`#next-steps`) goes to its heading, not to a new tab.
        onClickCapture={(e) => {
          const href = (e.target as Element).closest("a")?.getAttribute("href");
          if (!href?.startsWith("#")) return;
          e.preventDefault();
          if (editor && !e.metaKey && !e.ctrlKey) return;
          const slug = headingSlug(href.slice(1));
          if (root.current && findHeading(root.current, slug)) goTo(slug);
        }}
        onMouseLeave={() => setLinked(null)}
        onMouseOver={(e) => {
          if (!onCopySection || !root.current) return;
          const heading = (e.target as Element).closest<HTMLElement>("h1,h2,h3,h4,h5,h6");
          const slug = heading && slugOfHeading(root.current, heading);
          if (!slug) return;
          const box = heading.getBoundingClientRect();
          const at = root.current.getBoundingClientRect();
          setLinked({
            slug,
            top: box.top - at.top + root.current.scrollTop + Math.min(box.height, 32) / 2 - 14,
            left: box.left - at.left - 28,
          });
        }}
      >
        <div className="mx-auto max-w-3xl px-12 pt-12 pb-24 [&_:is(h1,h2,h3,h4,h5,h6)]:scroll-mt-4">
          {editor ? <EditorContent editor={editor} /> : <FormattedMessageBody html={html} roomId={roomId} />}
        </div>
        {linked && onCopySection ? (
          <IconButton
            size="small"
            icon={<LinkIcon />}
            label="Copy link to this section"
            className="absolute"
            style={{ top: linked.top, left: linked.left }}
            // The table of contents holds the same links for the keyboard.
            tabIndex={-1}
            onClick={() => onCopySection(linked.slug)}
          />
        ) : null}
        {onComment ? (
          <SelectionComment
            root={root}
            roomId={roomId}
            workforceSpaceId={workforceSpaceId}
            fabrium={fabrium}
            onComment={onComment}
          />
        ) : null}
      </div>
    </div>
  );
}

const BAR = ["w-5", "w-4", "w-3", "w-2.5", "w-2", "w-1.5"];
const INDENT = ["pl-2", "pl-5", "pl-8", "pl-11", "pl-14", "pl-16"];

/** One bar per heading, shorter for a deeper level; pointing at them or focusing them opens the list. */
function TableOfContents({
  headings,
  href,
  onSelect,
}: {
  headings: readonly DocumentHeading[];
  href?: (slug: string) => string;
  onSelect: (slug: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (headings.length === 0) return null;
  const top = Math.min(...headings.map((h) => h.level));
  function select(slug: string) {
    onSelect(slug);
    // No pointer leaves the list on a touch screen, so it would stay over the text.
    if (window.matchMedia("(hover: none)").matches) setOpen(false);
  }
  return (
    <nav
      aria-label="Table of contents"
      data-testid="document-toc"
      className="absolute top-12 left-0 z-[7] max-h-[calc(100%-6rem)]"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation();
        setOpen(false);
      }}
    >
      <button
        type="button"
        aria-label="Show the table of contents"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen(true)}
        className="flex max-h-[60vh] cursor-pointer flex-col gap-2 overflow-hidden rounded-utility p-2.5"
      >
        {headings.map((h) => (
          <span
            key={h.slug}
            data-level={h.level}
            className={cn("h-0.5 shrink-0 rounded-pill bg-text-tertiary", BAR[h.level - top])}
          />
        ))}
      </button>
      {open ? (
        <ul
          id={listId}
          className="absolute top-0 left-1 flex max-h-[60vh] w-64 flex-col overflow-y-auto rounded-card border border-border bg-surface-primary p-1 shadow-modal"
        >
          {headings.map((h) => {
            const row = cn(
              "block w-full cursor-pointer truncate rounded-utility py-1 pr-2 text-left text-caption1 text-text-secondary hover:bg-surface-secondary hover:text-text-primary",
              INDENT[h.level - top],
            );
            return (
              <li key={h.slug}>
                {href ? (
                  <a
                    href={href(h.slug)}
                    title={h.text}
                    className={row}
                    onClick={(e) => {
                      // A modified click opens the link as the browser does.
                      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                      e.preventDefault();
                      select(h.slug);
                    }}
                  >
                    {h.text}
                  </a>
                ) : (
                  <button type="button" title={h.text} className={row} onClick={() => select(h.slug)}>
                    {h.text}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
    </nav>
  );
}

const HIGHLIGHT = "fab-comment";
/** Height the button needs above the selection. */
const ROOM_ABOVE = 44;

/** A small toolbar over the selected text; its comment button opens the note. */
function SelectionComment({
  root,
  roomId,
  workforceSpaceId,
  fabrium,
  onComment,
}: {
  root: { current: HTMLDivElement | null };
  roomId: string;
  workforceSpaceId: string | null;
  fabrium: boolean;
  onComment: SendComment;
}) {
  const [picked, setPicked] = useState<{ target: TextTarget; range: Range; x: number; y: number; below: boolean } | null>(null);
  const [writing, setWriting] = useState(false);
  const field = useRef<MessageInputHandle>(null);
  const [typed, setTyped] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toFabrium, setToFabrium] = useState(false);
  const [sending, setSending] = useState(false);
  const noteOpen = useRef(false);
  noteOpen.current = writing;

  useEffect(() => {
    let dragging = false;
    const read = () => {
      const el = root.current;
      // The note takes the focus, and with it the selection: what it is about stays.
      if (!el || dragging || noteOpen.current) return;
      const sel = window.getSelection();
      const range = sel && sel.rangeCount > 0 && !sel.isCollapsed ? sel.getRangeAt(0) : null;
      const text = range && el.contains(range.commonAncestorContainer) ? clip(sel!.toString()) : "";
      if (!range || !text) return setPicked(null);
      const start = range.startContainer;
      const where = sectionOf(el, start instanceof Element ? start : start.parentElement!);
      const box = range.getBoundingClientRect();
      const at = el.getBoundingClientRect();
      const below = box.top - at.top < ROOM_ABOVE;
      setPicked({
        target: where ? { kind: "text", text, where } : { kind: "text", text },
        range: range.cloneRange(),
        x: Math.min(Math.max(box.left + box.width / 2 - at.left, 24), Math.max(24, at.width - 24)),
        y: (below ? box.bottom + 6 : box.top - 6) - at.top + el.scrollTop,
        below,
      });
    };
    const down = (e: PointerEvent) => {
      dragging = root.current?.contains(e.target as globalThis.Node) ?? false;
    };
    const up = () => {
      dragging = false;
      // The browser clears an old selection after this event.
      setTimeout(read);
    };
    document.addEventListener("selectionchange", read);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
    return () => {
      document.removeEventListener("selectionchange", read);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
    };
  }, [root]);

  useEffect(() => {
    const highlights = globalThis.CSS?.highlights;
    if (!writing || !picked || !highlights) return;
    highlights.set(HIGHLIGHT, new Highlight(picked.range));
    return () => void highlights.delete(HIGHLIGHT);
  }, [writing, picked]);

  function close() {
    setWriting(false);
    setPicked(null);
    setTyped(false);
    setError(null);
    setToFabrium(false);
  }

  async function send(comment: { body: string; mentionUserIds: string[] }) {
    if (!picked) return;
    setSending(true);
    const sent = await onComment(picked.target, comment, toFabrium && fabrium);
    setSending(false);
    // The field keeps its text when the send throws.
    if (!sent) throw new Error("The comment was not sent. Try again.");
    close();
  }

  if (!picked) return null;
  return (
    <Popover open={writing} onOpenChange={(open) => !open && close()}>
      <PopoverAnchor asChild>
        <div
          role="toolbar"
          aria-label="Selected text"
          data-testid="selection-toolbar"
          // A press keeps the selection.
          onMouseDown={(e) => e.preventDefault()}
          className={cn(
            "absolute z-[8] flex -translate-x-1/2 rounded-card border border-border bg-surface-primary p-1 shadow-modal",
            !picked.below && "-translate-y-full",
          )}
          style={{ left: picked.x, top: picked.y }}
        >
          <IconButton size="small" icon={<CommentIcon />} label="Comment" onClick={() => setWriting(true)} />
        </div>
      </PopoverAnchor>
      <PopoverContent
        side="bottom"
        collisionPadding={8}
        aria-label="New comment"
        data-testid="comment-popover"
        className="w-80"
        // A click elsewhere or Escape (it also closes the suggestions) never loses a comment that was started.
        onInteractOutside={(e) => typed && e.preventDefault()}
        onEscapeKeyDown={(e) => typed && e.preventDefault()}
      >
        <div className="flex flex-col gap-2">
          <p className="truncate text-caption1 text-text-secondary">&ldquo;{picked.target.text}&rdquo;</p>
          <MessageInput
            ref={field}
            roomId={roomId}
            workforceSpaceId={workforceSpaceId}
            ariaLabel="Comment"
            placeholder="Write a comment. @ mentions a person."
            slashCommands={false}
            attachments={false}
            sendButton={false}
            disabled={sending}
            error={error}
            onError={setError}
            onTextChange={(text) => setTyped(text.trim() !== "")}
            onSubmit={send}
          />
          <label
            className={cn(
              "flex items-center gap-2 text-caption1 text-text-secondary",
              fabrium ? "cursor-pointer" : "cursor-not-allowed",
            )}
          >
            <input
              type="checkbox"
              checked={toFabrium && fabrium}
              disabled={!fabrium}
              onChange={(e) => setToFabrium(e.target.checked)}
              className="size-3.5 accent-accent-brand"
            />
            {fabrium ? "Send to Fabrium" : "Send to Fabrium (no agent in this room)"}
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" size="xs" variant="ghost" disabled={sending} onClick={close}>
              Cancel
            </Button>
            <Button type="button" size="xs" disabled={!typed || sending} onClick={() => void field.current?.submit()}>
              Comment
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The bar under a document that can be edited: formatting, and a request to Fabrium. */
export function DocumentDock({
  editor,
  onAsk,
  askBlocked,
  placeholder = "Ask Fabrium to change this document",
}: {
  editor: Editor;
  /** Sends the request; false when it was not sent. */
  onAsk: (prompt: string) => Promise<boolean>;
  /** Why Fabrium cannot be asked now, or null. */
  askBlocked: string | null;
  placeholder?: string;
}) {
  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  return (
    <div
      data-testid="document-dock"
      className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-surface-primary px-3 py-2"
    >
      <DocumentToolbar editor={editor} />
      <form
        className="flex min-w-56 flex-1 items-center gap-1 rounded-utility border border-surface-border-secondary bg-surface-secondary pr-1 pl-3 focus-within:border-ring"
        onSubmit={(e) => {
          e.preventDefault();
          if (!prompt.trim() || sending || askBlocked) return;
          setSending(true);
          void onAsk(prompt.trim()).then((sent) => {
            setSending(false);
            // Words typed while it was sent stay.
            if (sent) setPrompt((now) => (now === prompt ? "" : now));
          });
        }}
      >
        <input
          aria-label="Ask Fabrium"
          value={prompt}
          disabled={askBlocked !== null}
          placeholder={askBlocked ?? placeholder}
          onChange={(e) => setPrompt(e.target.value)}
          className="h-8 min-w-0 flex-1 bg-transparent text-body2 text-text-primary outline-none placeholder:text-text-tertiary disabled:cursor-not-allowed"
        />
        <IconButton
          type="submit"
          size="small"
          icon={<SendIcon />}
          label="Send to Fabrium"
          disabled={!prompt.trim() || sending || askBlocked !== null}
        />
      </form>
    </div>
  );
}
