import type { MatrixClient } from "matrix-js-sdk";
import { describe, expect, it, vi } from "vitest";
import { readArtifactRefs, stripArtifactRefs } from "@/lib/artifacts/refs";
import { commentMessage, createDocument } from "./fabrium-document";

const ref = {
  identifier: "plan",
  title: "Plan",
  version: 1,
  event_id: "$v1",
  target: { kind: "text" as const, text: "March", where: 'section "Plan"' },
  note: "",
};

describe("createDocument", () => {
  it("sends nothing for a document that is too large", async () => {
    const sendMessage = vi.fn();
    const client = { sendMessage } as unknown as MatrixClient;
    await expect(createDocument(client, "!r:h", "x".repeat(512_001), { onThread: vi.fn() })).rejects.toThrow(/limit/);
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe("commentMessage", () => {
  it("puts the comment first, mentions each person once, and reads back as the comment", () => {
    const c = commentMessage("@ana:h is this right?", ref, { mentions: ["@ana:h", "@ana:h"], quiet: true });
    expect(c.body).toMatch(/^@ana:h is this right\?\n\n\[Annotation 1/);
    expect(c["m.mentions"]).toEqual({ user_ids: ["@ana:h"] });
    expect(c["dev.fabrium.quiet"]).toBe(true);
    expect(stripArtifactRefs(c.body as string, readArtifactRefs(c))).toBe("@ana:h is this right?");
  });

  it("is not quiet for an agent, and has no empty mentions", () => {
    const c = commentMessage("fix it", ref, { mentions: [], quiet: false });
    expect(c).not.toHaveProperty("dev.fabrium.quiet");
    expect(c).not.toHaveProperty("m.mentions");
  });
});
