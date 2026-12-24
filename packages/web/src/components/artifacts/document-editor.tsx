import { Node } from "@tiptap/core";
import Placeholder from "@tiptap/extension-placeholder";
import { type Editor, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useRef } from "react";
import { Markdown } from "tiptap-markdown";
import { FormattingToolbar } from "@/components/rooms/editor/formatting-toolbar";
import { FormattedMessageBody, PROSE } from "@/components/timeline/formatted-message-body";
import { NativeSelect } from "@/components/ui/native-select";
import { documentHtml, RAW_BLOCK, toEditorMarkdown } from "@/lib/artifacts/document";
import { cn } from "@/lib/utils";

/** A block the editor cannot write back without loss (a table, HTML): shown, not edited, saved unchanged. */
const rawBlock = (roomId: string) =>
  Node.create({
    name: "rawBlock",
    group: "block",
    atom: true,
    addAttributes: () => ({ source: { default: "", rendered: false } }),
    parseHTML: () => [
      {
        tag: "pre",
        // Before the code block's rule, which reads the same element. The node itself keeps the
        // default priority: a higher one makes it the block that Enter creates.
        priority: 100,
        getAttrs: (el) => {
          const code = el.querySelector(`code.language-${RAW_BLOCK}`);
          return code ? { source: code.textContent?.replace(/\n$/, "") ?? "" } : false;
        },
      },
    ],
    // What a copy carries: the parse rule above reads it back.
    renderHTML: ({ node }) => ["pre", ["code", { class: `language-${RAW_BLOCK}` }, String(node.attrs.source)]],
    addNodeView: () =>
      ReactNodeViewRenderer(({ node, selected }) => (
        <NodeViewWrapper
          contentEditable={false}
          data-testid="document-raw-block"
          className={cn("rounded-utility", selected && "outline-2 outline-offset-2 outline-accent-brand")}
        >
          <FormattedMessageBody html={documentHtml(String(node.attrs.source))} roomId={roomId} />
        </NodeViewWrapper>
      )),
    addStorage: () => ({
      markdown: {
        serialize(
          state: { text: (text: string, escape: boolean) => void; closeBlock: (node: unknown) => void },
          node: { attrs: { source: string } },
        ) {
          state.text(node.attrs.source, false);
          state.closeBlock(node);
        },
      },
    }),
  });

/**
 * The starter kit, with inline code that can also be a link or bold: its default drops the other
 * marks, so [`a.ts`](url) would lose its link. The low priority writes the backticks innermost.
 */
const Kit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((e) => {
      if (e.name === "code") return e.extend({ excludes: "", priority: 50 } as object);
      // Text typed after a link is not part of it.
      if (e.name === "link") return e.extend({ inclusive: () => false } as object);
      return e;
    });
  },
});

/** Without the empty paragraphs at the end, which the editor adds by itself. */
const read = (editor: Editor) =>
  (editor.storage as unknown as { markdown: { getMarkdown: () => string } }).markdown.getMarkdown().trimEnd();

/**
 * The editor of a document: it reads and writes Markdown, and Markdown typed into it applies
 * (`# `, `- `, `**bold**`). `onChange` gets the text after each change the user makes.
 */
export function useDocumentEditor({
  value,
  roomId,
  onChange,
  autoFocus = false,
}: {
  value: string;
  roomId: string;
  onChange: (markdown: string) => void;
  autoFocus?: boolean;
}): Editor | null {
  const change = useRef(onChange);
  change.current = onChange;
  // The text the editor holds, as `value` names it, and as the editor writes it.
  const held = useRef(value);
  const written = useRef<string | null>(null);
  const editor = useEditor(
    {
      content: toEditorMarkdown(value),
      autofocus: autoFocus ? "start" : false,
      extensions: [
        rawBlock(roomId),
        Kit.configure({ link: {
            openOnClick: false,
            autolink: true,
            // `.md` and `.sh` are also top-level domains: README.md is a file, not a link.
            shouldAutoLink: (url) => /^(?:https?:\/\/|www\.|mailto:)|@/i.test(url),
          }, }),
        Placeholder.configure({
          showOnlyCurrent: false,
          placeholder: ({ editor: ed, node, pos }) =>
            node.type.name === "heading"
              ? pos === 0
                ? "Title"
                : "Heading"
              : node.type.name === "paragraph" && ed.state.doc.childCount <= 2
                ? "Write here. Markdown works: # for a heading, - for a list."
                : "",
        }),
        Markdown.configure({ html: false, transformPastedText: true, transformCopiedText: true }),
      ],
      editorProps: {
        attributes: {
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": "Document text",
          spellcheck: "true",
          class: cn(PROSE, "document-editor min-h-60 caret-text-primary outline-none"),
        },
        transformPastedText: (text, plain) => (plain ? text : toEditorMarkdown(text, true)),
        // A plain click places the caret, so a link opens with Cmd or Ctrl held.
        handleClick: (_view, _pos, event) => {
          if (!event.metaKey && !event.ctrlKey) return false;
          const href = (event.target as Element).closest("a")?.getAttribute("href");
          // `DocumentView` follows a link inside the document.
          if (href && !href.startsWith("#")) window.open(href, "_blank", "noopener,noreferrer");
          return Boolean(href);
        },
      },
      onUpdate: ({ editor: ed }) => {
        const next = read(ed);
        // Moving the caret can add an empty last paragraph: no words changed, so nothing is saved.
        if (next === written.current) return;
        written.current = next;
        held.current = next;
        change.current(next);
      },
    },
    [roomId],
  );

  // Not in `onCreate`: that fires after the first changes can.
  useEffect(() => {
    if (!editor) return;
    written.current = read(editor);
    // The editor adds the paragraph after a title or a table on its first transaction: this one.
    editor.view.dispatch(editor.state.tr);
  }, [editor]);

  // Text from outside (an agent, Undo in the panel) replaces what the editor holds.
  useEffect(() => {
    if (!editor || value === held.current) return;
    held.current = value;
    // Not an undo step: Cmd+Z here would remove what the other person or the agent wrote.
    editor.chain().setMeta("addToHistory", false).setContent(toEditorMarkdown(value), { emitUpdate: false }).run();
    written.current = read(editor);
  }, [editor, value]);

  return editor;
}

const STYLES = [
  { value: "0", label: "Text" },
  { value: "1", label: "Heading 1" },
  { value: "2", label: "Heading 2" },
  { value: "3", label: "Heading 3" },
];

/** The document's toolbar: the block's style, then the composer's formatting buttons. */
export function DocumentToolbar({ editor }: { editor: Editor }) {
  const level = useEditorState({
    editor,
    selector: ({ editor: ed }) => (ed.isActive("heading") ? Number(ed.getAttributes("heading").level) : 0),
  });
  return (
    <div
      role="toolbar"
      aria-label="Document formatting"
      // The padding holds the focus ring, which the scroll area cuts off at its edge.
      className="-m-1.5 flex max-w-[calc(100%+0.75rem)] items-center gap-2 overflow-x-auto p-1.5"
    >
      <NativeSelect
        aria-label="Text style"
        value={String(level)}
        onChange={(e) => {
          const next = Number(e.target.value) as 0 | 1 | 2 | 3;
          const chain = editor.chain().focus();
          if (next === 0) chain.setParagraph().run();
          else chain.setHeading({ level: next }).run();
        }}
        className="h-7 w-28 shrink-0 px-2 py-0 text-caption1"
      >
        {STYLES.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
        {level > 3 ? <option value={String(level)}>{`Heading ${level}`}</option> : null}
      </NativeSelect>
      <FormattingToolbar editor={editor} />
    </div>
  );
}
