import { describe, expect, it } from "vitest";
import {
  artifactIdentifier,
  documentTitle,
  findHeading,
  headingSlug,
  isBlankDocument,
  readHeadings,
  toEditorMarkdown,
} from "./document";

function rendered(html: string) {
  const root = document.createElement("div");
  root.innerHTML = html;
  return root;
}

describe("document headings", () => {
  it("numbers a repeated heading's slug and finds each one", () => {
    const root = rendered("<h1>Plan</h1><h2>Next steps!</h2><h3> </h3><h2>Next steps</h2><h3>Über uns</h3>");
    expect(readHeadings(root)).toEqual([
      { level: 1, text: "Plan", slug: "plan" },
      { level: 2, text: "Next steps!", slug: "next-steps" },
      { level: 2, text: "Next steps", slug: "next-steps-2" },
      { level: 3, text: "Über uns", slug: "über-uns" },
    ]);
    expect(findHeading(root, "next-steps-2")?.textContent).toBe("Next steps");
    expect(findHeading(root, "gone")).toBeUndefined();
    expect(headingSlug("???")).toBe("section");
  });
});

describe("document title", () => {
  it("takes the first heading, else the first line", () => {
    expect(documentTitle("intro\n\n## Goals \\*\n")).toBe("Goals *");
    expect(documentTitle("Only text\nmore")).toBe("Only text");
    expect(documentTitle("Setup\n\n```sh\n# install\n```\n\n## The **plan**")).toBe("The plan");
    expect(documentTitle("#\n")).toBe("Untitled document");
    expect(isBlankDocument("#\n\n")).toBe(true);
    expect(isBlankDocument("# A")).toBe(false);
  });

  it("gives an identifier the daemon accepts, whatever the title's script", () => {
    expect(artifactIdentifier("Über uns: Q3")).toBe("uber-uns-q3");
    expect(artifactIdentifier("計画")).toBe("document");
  });
});

describe("toEditorMarkdown", () => {
  it("leaves what the editor can write back", () => {
    const text = "# A\n\nSome **bold** [link](https://x.y).\n\n- one\n- two\n\n```ts\nlet a;\n```\n";
    expect(toEditorMarkdown(text)).toBe(text);
  });

  it("wraps front matter, but not a rule and a heading in the text", () => {
    expect(toEditorMarkdown("---\ntitle: x\n---\n\n# A")).toBe("\n\n```fab-raw\n---\ntitle: x\n---\n```\n\n\n# A");
    expect(toEditorMarkdown("---\n\ntext\n\n---\n")).not.toContain("fab-raw");
  });

  it.each([
    ["a table", "| a | b |\n|---|---|\n| 1 | 2 |"],
    ["an image", "See ![alt](mxc://h/x)"],
    ["a link the editor drops", "See [a room](matrix:r/x)"],
    ["a footnote", "A claim[^1]"],
    ["single-tilde strikethrough", "~old~ new"],
    ["HTML", "<details><summary>More</summary>x</details>"],
    ["tasks", "- [ ] one\n- [x] two"],
    ["a code block that holds a fence", "````md\n```ts\nx\n```\n````"],
    ["a code block in the raw block's language", "```fab-raw\n# x\n```"],
    ["the same with tildes", "~~~fab-raw\n# x\n~~~"],
    ["the same in a list", "- a\n\n  ```fab-raw\n  # x\n  ```"],
    ["the same in a quote", "> ```fab-raw\n> # x\n> ```"],
  ])("wraps %s whole", (_name, block) => {
    const out = toEditorMarkdown(`before\n\n${block}\n\nafter\n`);
    expect(out).toContain(`fab-raw\n${block}\n`);
    expect(out.startsWith("before")).toBe(true);
    expect(out.trimEnd().endsWith("after")).toBe(true);
  });
});
