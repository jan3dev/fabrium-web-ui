import { afterEach, describe, expect, it, vi } from "vitest";
import { cachedThumbnail, clearThumbnails, storeThumbnail, thumbnailKey } from "./thumbnail";

// thumbnailSvg is not tested here: DOMPurify does not sanitize under happy-dom.

/** The Cache API as far as the thumbnails use it. */
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  return {
    delete: async (name: string) => stores.delete(name),
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        match: async (url: string) => store.get(url)?.clone(),
        put: async (url: string, res: Response) => void store.set(url, res),
      };
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("thumbnailKey", () => {
  it("is the media hash, else the event that holds the content", () => {
    expect(thumbnailKey({ sha256: "ab".repeat(32), headEventId: "$head" })).toBe("ab".repeat(32));
    expect(thumbnailKey({ headEventId: "$head" })).toBe("$head");
  });
});

describe("thumbnail cache", () => {
  it("misses, then returns what was stored under the same key", async () => {
    vi.stubGlobal("caches", fakeCaches());
    expect(await cachedThumbnail("$a")).toBeNull();
    await storeThumbnail("$a", new Blob(["png"], { type: "image/webp" }));
    expect(await (await cachedThumbnail("$a"))?.text()).toBe("png");
    expect(await cachedThumbnail("$b")).toBeNull();
  });

  it("misses where the Cache API is missing", async () => {
    vi.stubGlobal("caches", undefined);
    expect(await cachedThumbnail("$a")).toBeNull();
    await expect(storeThumbnail("$a", new Blob([]))).resolves.toBeUndefined();
  });

  it("does not store after sign-out a thumbnail asked for before it", async () => {
    vi.stubGlobal("caches", fakeCaches());
    const blob = new Blob(["png"], { type: "image/webp" });
    await storeThumbnail("$a", blob);
    await clearThumbnails();
    expect(await cachedThumbnail("$a")).toBeNull();
    // Generation 0 is the one this file's earlier stores ran in: the only sign-out is the one above.
    await storeThumbnail("$a", blob, 0);
    expect(await cachedThumbnail("$a")).toBeNull();
    await storeThumbnail("$a", blob);
    expect(await (await cachedThumbnail("$a"))?.text()).toBe("png");
  });
});
