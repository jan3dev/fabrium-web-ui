import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Editor } from "@tiptap/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useDocumentEditor } from "./document-editor";
import { DocumentView } from "./document-view";

const TABLE = "| a | b |\n|---|---|\n| 1 | 2 |";
// The test DOM loses the first element DOMPurify sees, so the document starts with a line of text.
const DOC = `Draft\n\n# Plan\n\nFirst words.\n\n${TABLE}\n\n## Next steps\n\n- one\n- two`;

let editor: Editor | null = null;
function Editing({ value, onChange }: { value: string; onChange: (t: string) => void }) {
  editor = useDocumentEditor({ value, roomId: "!r:h", onChange });
  return <DocumentView text={value} roomId="!r:h" editor={editor} />;
}
const wrap = (ui: React.ReactNode) => (
  <MemoryRouter>
    <TooltipProvider>{ui}</TooltipProvider>
  </MemoryRouter>
);

describe("useDocumentEditor", () => {
  it("saves nothing on a caret move, keeps a table byte for byte, and takes text from outside", () => {
    const onChange = vi.fn();
    const { rerender } = render(wrap(<Editing value={DOC} onChange={onChange} />));
    act(() => void editor!.commands.setTextSelection(3));
    expect(onChange).not.toHaveBeenCalled();

    act(() => void editor!.commands.insertContentAt(1, "My "));
    expect(onChange).toHaveBeenLastCalledWith(DOC.replace("Draft", "My Draft"));

    onChange.mockClear();
    rerender(wrap(<Editing value={"# From the agent"} onChange={onChange} />));
    expect(editor!.getText()).toContain("From the agent");
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([
    "```fab-raw\n# not a heading *x*\n```",
    "~~~fab-raw\n# not a heading *x*\n~~~",
    "- one\n\n  ```fab-raw\n  # not a heading *x*\n  ```",
    "> ```fab-raw\n> # not a heading *x*\n> ```",
  ])("keeps the fences of a user's own fab-raw block: %j", (block) => {
    const onChange = vi.fn();
    const text = `Intro\n\n${block}\n\nOutro`;
    render(wrap(<Editing value={text} onChange={onChange} />));
    act(() => void editor!.commands.insertContentAt(1, "Z"));
    expect(onChange).toHaveBeenLastCalledWith(`Z${text}`);
  });

  it("keeps a link and bold on inline code", () => {
    const onChange = vi.fn();
    const text = "Draft\n\nSee [`a.ts`](https://x.y) and **`b`** and *`c`* and ~~`d`~~.";
    render(wrap(<Editing value={text} onChange={onChange} />));
    act(() => void editor!.commands.insertContentAt(1, "My "));
    expect(onChange).toHaveBeenLastCalledWith(text.replace("Draft", "My Draft"));
  });

  it("lists the headings of text from outside, which undo does not remove", () => {
    const onChange = vi.fn();
    const { rerender } = render(wrap(<Editing value={"# One\n\nhello"} onChange={onChange} />));
    act(() => void editor!.commands.insertContentAt(6, "typed "));
    const next = "# One\n\n## From the agent\n\nnew";
    rerender(wrap(<Editing value={next} onChange={onChange} />));
    expect(screen.getByRole("button", { name: "Show the table of contents" }).children).toHaveLength(2);
    onChange.mockClear();
    act(() => void editor!.commands.undo());
    expect(editor!.getText()).toContain("From the agent");
    expect(editor!.getText()).not.toContain("hello");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps a pasted table and pasted code with a tag", () => {
    const onChange = vi.fn();
    render(wrap(<Editing value={"p\n\nq"} onChange={onChange} />));
    act(() => void editor!.commands.setTextSelection(2));
    const copied = `Intro\n\n${TABLE}\n\nArray<string>`;
    fireEvent.paste(editor!.view.dom, {
      clipboardData: { getData: (type: string) => (type === "text/plain" ? copied : ""), files: [], types: ["text/plain"] },
    });
    const saved = onChange.mock.lastCall![0] as string;
    expect(saved).toContain(TABLE);
    expect(saved).toContain("Array&lt;string&gt;");
  });

  it("links a typed address, not a typed file name", () => {
    const onChange = vi.fn();
    render(wrap(<Editing value="p" onChange={onChange} />));
    act(() => {
      editor!.commands.setTextSelection(2);
      for (const c of " README.md www.x.org ") editor!.view.dispatch(editor!.state.tr.insertText(c));
    });
    expect(onChange.mock.lastCall![0]).toContain("p README.md [www.x.org](http://www.x.org)");
  });

  it("starts a blank document with an empty title and an empty paragraph", () => {
    const onChange = vi.fn();
    render(wrap(<Editing value="#" onChange={onChange} />));
    expect(editor!.getJSON().content?.map((n) => n.type)).toEqual(["heading", "paragraph"]);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("DocumentView", () => {
  it("lists the headings on focus and links each one", () => {
    const onSection = vi.fn();
    render(wrap(<DocumentView text={DOC} roomId="!r:h" sectionHref={(s) => `/doc?section=${s}`} onSection={onSection} />));
    const toggle = screen.getByRole("button", { name: "Show the table of contents" });
    expect([...toggle.children].map((b) => (b as HTMLElement).dataset.level)).toEqual(["1", "2"]);
    expect(screen.queryByRole("link", { name: "Next steps" })).toBeNull();
    act(() => toggle.focus());
    const link = screen.getByRole("link", { name: "Next steps" });
    expect(link).toHaveAttribute("href", "/doc?section=next-steps");
    fireEvent.click(link);
    expect(onSection).toHaveBeenCalledWith("next-steps");
  });

  it("goes to the heading of a link inside the document", () => {
    const onSection = vi.fn();
    render(wrap(<DocumentView text={`${DOC}\n\n[Jump](#next-steps)`} roomId="!r:h" onSection={onSection} />));
    fireEvent.click(screen.getByRole("link", { name: "Jump" }));
    expect(onSection).toHaveBeenCalledWith("next-steps");
  });

  it("comments on selected text with its section; a comment that was not sent keeps its text", async () => {
    Range.prototype.getBoundingClientRect ??= () => new DOMRect();
    const onComment = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(wrap(<DocumentView text={DOC} roomId="!r:h" onComment={onComment} fabrium />));
    act(() => {
      window.getSelection()!.selectAllChildren(screen.getByText("First words."));
      document.dispatchEvent(new Event("selectionchange"));
    });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    const field = screen.getByRole("textbox", { name: "Comment" }) as HTMLElement & { editor: Editor };
    act(() => void field.editor.commands.insertContent("Which words?"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Send to Fabrium" }));
    const submit = () => fireEvent.click(within(screen.getByTestId("comment-popover")).getByRole("button", { name: "Comment" }));
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("not sent");
    expect(onComment).toHaveBeenLastCalledWith(
      { kind: "text", text: "First words.", where: 'section "Plan"' },
      expect.objectContaining({ body: "Which words?", mentionUserIds: [] }),
      true,
    );
    expect(field).toHaveTextContent("Which words?");
    submit();
    await waitFor(() => expect(screen.queryByTestId("comment-popover")).toBeNull());
    expect(onComment).toHaveBeenCalledTimes(2);
  });
});
