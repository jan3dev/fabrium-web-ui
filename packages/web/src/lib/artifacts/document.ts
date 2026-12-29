import DOMPurify from "dompurify";
import { Marked, type Token } from "marked";

/** A section of a document: a heading, with the slug its link uses. */
export interface DocumentHeading {
  level: number;
  text: string;
  slug: string;
}

/** The part of a link that names a section: `Next steps` → `next-steps`. */
export function headingSlug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 80) || "section"
  );
}

/** A title as an artifact identifier: the daemon accepts ASCII only (`IDENTIFIER` in transport-matrix). */
export const artifactIdentifier = (title: string) =>
  title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-/, "")
    .slice(0, 60)
    .replace(/-$/, "") || "document";

function headingElements(root: HTMLElement): (DocumentHeading & { el: HTMLElement })[] {
  const used = new Set<string>();
  return [...root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")].flatMap((el) => {
    const text = el.textContent?.trim() ?? "";
    if (!text) return [];
    const stem = headingSlug(text);
    let slug = stem;
    for (let n = 2; used.has(slug); n++) slug = `${stem}-${n}`;
    used.add(slug);
    return [{ level: Number(el.tagName[1]), text, slug, el }];
  });
}

/** The headings a rendered document shows, in order. A repeated heading gets a numbered slug. */
export const readHeadings = (root: HTMLElement): DocumentHeading[] =>
  headingElements(root).map(({ level, text, slug }) => ({ level, text, slug }));

export const findHeading = (root: HTMLElement, slug: string): HTMLElement | undefined =>
  headingElements(root).find((h) => h.slug === slug)?.el;

export const slugOfHeading = (root: HTMLElement, el: Element): string | undefined =>
  headingElements(root).find((h) => h.el === el)?.slug;

/** The title a document's text gives it, without its formatting: its first heading, else its first line. */
export function documentTitle(markdown: string): string {
  // Parsed inert and read as text only, never shown.
  const { body } = new DOMParser().parseFromString(parser.parse(markdown, { async: false }), "text/html");
  const line =
    readHeadings(body)[0]?.text ?? (body.textContent ?? "").split("\n").find((l) => /[\p{L}\p{N}]/u.test(l)) ?? "";
  return line.replace(/\s+/g, " ").trim().slice(0, 200) || "Untitled document";
}

/** True when a document has no words yet, only its empty title and text. */
export const isBlankDocument = (markdown: string) => !/[\p{L}\p{N}]/u.test(markdown);

const parser = new Marked({ gfm: true });

/** Markdown as sanitized HTML. No images: a remote src would load from the app's origin. */
export const documentHtml = (markdown: string) =>
  DOMPurify.sanitize(parser.parse(markdown, { async: false }), { FORBID_TAGS: ["img"] });

/** The code block language that carries a block the editor keeps as it is. */
export const RAW_BLOCK = "fab-raw";

/** What the editor writes back without loss. Anything else (tables, images, HTML, tasks) is kept raw. */
const EDITABLE = new Set([
  "heading", "paragraph", "text", "space", "list", "list_item", "code", "blockquote",
  "strong", "em", "del", "codespan", "link", "br", "hr", "escape",
]);

function isEditable(t: Token): boolean {
  if (!EDITABLE.has(t.type)) return false;
  if (t.type === "list_item") return !t.task;
  // The editor knows only `~~`, and it escapes a footnote's brackets.
  if (t.type === "del") return t.raw.startsWith("~~");
  if (t.type === "text") return !/\[\^[^\]\s]+\]/.test(t.raw);
  // The editor writes three backticks and keeps only the first word of the language.
  // The editor reads `fab-raw` as a wrapped block, so a user's own block with that language is wrapped too.
  if (t.type === "code") return !t.text.includes("```") && !/\s/.test(t.lang ?? "") && t.lang !== RAW_BLOCK;
  // `[text][ref]` needs its definition, which can sit anywhere in the document.
  // The editor drops a link with no address or with a scheme it does not know (`matrix:`).
  if (t.type === "link")
    return (
      !t.title &&
      !(t.raw.startsWith("[") && !t.raw.includes("](")) &&
      /^(?:(?:https?|mailto|tel):|(?![a-z][a-z0-9+.-]*:).)/i.test(t.href)
    );
  return true;
}

/** `source` as the code block that the editor reads as one block it keeps as it is. */
function wrapRaw(source: string): string {
  const longest = Math.max(2, ...[...source.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `\n\n${fence}${RAW_BLOCK}\n${source.replace(/\n+$/, "")}\n${fence}\n\n`;
}

/** YAML before the text. Markdown itself reads it as a line and a heading. */
const FRONT_MATTER = /^---\n(?=[\w-]+:)[\s\S]*?\n---(?:\n|$)/;

/**
 * The document for the editor: a top-level block that the editor cannot write back without
 * loss is wrapped in a `fab-raw` code block, which the editor shows as it is and saves unchanged.
 * In `pasted` text a tag stays text: `Array<string>` is more often code than HTML.
 */
export function toEditorMarkdown(markdown: string, pasted = false): string {
  const front = pasted ? "" : (FRONT_MATTER.exec(markdown)?.[0] ?? "");
  const blocks = parser
    .lexer(markdown.slice(front.length))
    .map((token) => {
      let safe = true;
      parser.walkTokens([token], (t) => {
        safe &&= isEditable(t) || (pasted && t.type === "html");
      });
      return safe ? token.raw : wrapRaw(token.raw);
    })
    .join("");
  return front ? wrapRaw(front) + blocks : blocks;
}
