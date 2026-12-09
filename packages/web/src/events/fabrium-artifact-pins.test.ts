import { describe, expect, it } from "vitest";
import { decodeArtifactPins, encodeArtifactPins, MAX_PINS, togglePin } from "./fabrium-artifact-pins";

const pin = { roomId: "!r:h.example", threadId: "$root", identifier: "pricing-page", title: "Pricing page", kind: "html" } as const;

const wire = (encodeArtifactPins([pin]).pins as Record<string, unknown>[])[0]!;

describe("artifact pins", () => {
  it("round-trips through the wire shape", () => {
    expect(decodeArtifactPins(encodeArtifactPins([pin]))).toEqual([pin]);
  });

  it("drops malformed and duplicate pins, and reads junk as none", () => {
    const pins = decodeArtifactPins({
      pins: [
        wire,
        wire,
        { ...wire, room_id: "nope" },
        { ...wire, thread_id: "nope" },
        { ...wire, identifier: "../x" },
        { ...wire, kind: "virus" },
        null,
        "x",
      ],
    });
    expect(pins).toEqual([pin]);
    expect(decodeArtifactPins(null)).toEqual([]);
    expect(decodeArtifactPins({ pins: "x" })).toEqual([]);
  });

  it("falls back to the identifier for an empty title", () => {
    expect(decodeArtifactPins({ pins: [{ ...wire, title: " \u0000 " }] })[0]?.title).toBe("pricing-page");
  });

  it("toggles, and refuses to grow past the cap", () => {
    expect(togglePin([], pin)).toEqual([pin]);
    expect(togglePin([pin], { ...pin, title: "Renamed since" })).toEqual([]);
    const full = Array.from({ length: MAX_PINS }, (_, i) => ({ ...pin, identifier: `a${i}` }));
    expect(togglePin(full, pin)).toBeNull();
    expect(togglePin(full, full[0]!)).toHaveLength(MAX_PINS - 1);
  });
});
