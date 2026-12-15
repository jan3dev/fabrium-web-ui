import DOMPurify from "dompurify";
import type { ArtifactKind, ArtifactVersion } from "@/model/types";

/**
 * Artifact thumbnails for the Artifacts page: drawn once per content, then read from the
 * Cache API. Markup is sanitized and drawn as an SVG `<img>`, which runs no script and
 * loads nothing from the network (no fonts, images or styles from outside the document).
 */

/** Kinds drawn as an image. Markdown and code show a text excerpt; the rest, a placeholder. */
export const RASTER_KINDS: ReadonlySet<ArtifactKind> = new Set(["html", "slides", "design", "motion", "svg"]);
export const EXCERPT_KINDS: ReadonlySet<ArtifactKind> = new Set(["markdown", "code"]);

const CACHE = "fabrium-thumbnails-v1";
/** The page is laid out at this viewport and drawn at half size. */
const VIEW = { width: 1280, height: 800 };
const SCALE = 0.5;

/** The content a thumbnail shows: the media hash, else the event that holds the shown content inline. */
export function thumbnailKey(v: Pick<ArtifactVersion, "sha256" | "headEventId">): string {
  return v.sha256 ?? v.headEventId;
}

const cacheUrl = (key: string) => new URL(`/_thumbnails/${encodeURIComponent(key)}`, location.origin).href;

/** Null on a miss, and where the Cache API is missing (an insecure origin). */
export async function cachedThumbnail(key: string): Promise<Blob | null> {
  if (typeof caches === "undefined") return null;
  const hit = await (await caches.open(CACHE)).match(cacheUrl(key));
  return hit ? hit.blob() : null;
}

/** Bumped at sign-out: a thumbnail asked for before it is not stored after it. */
let generation = 0;

/** Does nothing when `from`, the generation the thumbnail was asked for in, is over. */
export async function storeThumbnail(key: string, blob: Blob, from = generation): Promise<void> {
  if (typeof caches === "undefined" || from !== generation) return;
  const cache = await caches.open(CACHE);
  // Checked again: a sign-out while `open` ran left this cache to the next user.
  if (from !== generation) return;
  await cache.put(cacheUrl(key), new Response(blob, { headers: { "content-type": blob.type } }));
}

/** Sign-out: the next user of this browser gets none of these, nor the ones still being drawn. */
export async function clearThumbnails(): Promise<void> {
  generation++;
  if (typeof caches !== "undefined") await caches.delete(CACHE);
}

/** Sanitized content as one SVG document. */
export function thumbnailSvg(kind: ArtifactKind, text: string): string {
  if (kind === "svg") {
    const body = DOMPurify.sanitize(text, { USE_PROFILES: { svg: true, svgFilters: true }, RETURN_DOM: true }) as Element;
    const svg = body.querySelector("svg");
    if (!svg) throw new Error("No SVG element.");
    return new XMLSerializer().serializeToString(svg);
  }
  const root = DOMPurify.sanitize(text, { WHOLE_DOCUMENT: true, RETURN_DOM: true }) as Element;
  // The artifact's own canvas, as a browser shows a page with no background: not app chrome.
  root.setAttribute("style", `width:${VIEW.width}px;height:${VIEW.height}px;overflow:hidden;background:white`);
  const xhtml = new XMLSerializer().serializeToString(root);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${VIEW.width}" height="${VIEW.height}"><foreignObject width="100%" height="100%">${xhtml}</foreignObject></svg>`;
}

async function rasterize(svg: string): Promise<Blob> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = VIEW.width * SCALE;
  canvas.height = VIEW.height * SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No canvas.");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Fit and center: a page fills the box, an SVG keeps its own shape.
  const w = img.naturalWidth || VIEW.width;
  const h = img.naturalHeight || VIEW.height;
  const s = Math.min(canvas.width / w, canvas.height / h);
  ctx.drawImage(img, (canvas.width - w * s) / 2, (canvas.height - h * s) / 2, w * s, h * s);
  // Throws where the browser taints a canvas drawn from foreignObject: the card keeps its placeholder.
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("No image."))), "image/webp", 0.8),
  );
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * One at a time: each one lays out a whole page. Stored under `key` even if the card is
 * gone, so the next visit reads it. Not drawn or stored once the user who asked signed out.
 */
export function renderThumbnail(kind: ArtifactKind, text: string, key: string): Promise<Blob> {
  const from = generation;
  const run = queue.then(async () => {
    if (from !== generation) throw new Error("Signed out.");
    const blob = await rasterize(thumbnailSvg(kind, text));
    await storeThumbnail(key, blob, from).catch(() => undefined);
    return blob;
  });
  queue = run.catch(() => undefined);
  return run;
}
