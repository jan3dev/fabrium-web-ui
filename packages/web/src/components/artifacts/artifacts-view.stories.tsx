import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ArtifactVersion } from "@/model/types";
import { ArtifactTile, ArtifactsView } from "./artifacts-view";

const agent = { id: "@ws.coder:h.example", kind: "agent", displayName: "Coder · Payments", avatarUrl: null } as const;
const base: ArtifactVersion = {
  eventId: "$v1",
  headEventId: "$v1",
  identifier: "pricing-page",
  kind: "html",
  title: "Pricing page",
  body: "",
  version: 2,
  createdAt: Date.now() - 46 * 60_000,
  author: agent,
  threadRootId: "$root",
};

/** A stand-in for a drawn thumbnail: what the cache hands the card. */
const THUMBNAIL = `data:image/svg+xml,${encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' width='640' height='400'><rect width='640' height='400' fill='white'/>" +
    "<text x='40' y='100' font-family='sans-serif' font-size='48' font-weight='700'>Simple pricing</text>" +
    "<text x='40' y='150' font-family='sans-serif' font-size='22'>Three plans. Cancel any time.</text></svg>",
)}`;

const noop = () => {};
const tile = (artifact: ArtifactVersion, more: { thumbnail?: string; excerpt?: string; pinned?: boolean } = {}) => (
  <ArtifactTile
    key={artifact.identifier}
    artifact={artifact}
    roomName="payments"
    thumbnail={more.thumbnail ?? null}
    excerpt={more.excerpt ?? null}
    onOpen={noop}
    onOpenThread={noop}
    onCopyLink={noop}
    pinned={more.pinned}
    onTogglePin={noop}
  />
);

const meta = {
  title: "Artifacts/ArtifactsView",
  component: ArtifactsView,
  parameters: { layout: "fullscreen" },
  args: { loading: false, empty: false, onStart: noop },
  decorators: [
    (Story) => (
      <div className="h-svh">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ArtifactsView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A thumbnail (pinned: its menu offers Unpin), two text excerpts and two placeholders (kinds that are not drawn). */
export const Grid: Story = {
  args: {
    children: [
      tile(base, { thumbnail: THUMBNAIL, pinned: true }),
      tile(
        { ...base, identifier: "spec", kind: "markdown", title: "Notifications spec (draft)", createdAt: Date.now() - 86_400_000 },
        { excerpt: "# Notifications spec\n\nStatus: draft for discussion.\n\n## 1. Purpose\n\nThis spec covers three things that share one small piece of infrastructure." },
      ),
      tile(
        { ...base, identifier: "parser", kind: "code", language: "python", title: "Invoice parser" },
        { excerpt: "def parse(lines):\n    total = 0\n    for line in lines:\n        total += line.amount\n    return total" },
      ),
      tile({ ...base, identifier: "board", kind: "whiteboard", title: "Launch map" }),
      tile({
        ...base,
        identifier: "tokens",
        kind: "design-system",
        title: "Payments design system with a title long enough to be cut",
        edited: { by: { id: "@ada:h.example", kind: "human", displayName: "Ada", avatarUrl: null }, at: Date.now() - 5 * 60_000, saves: 2 },
      }),
    ],
  },
};
export const Loading: Story = { args: { loading: true } };
export const Empty: Story = { args: { empty: true } };
