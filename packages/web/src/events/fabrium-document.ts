import type { MatrixClient } from "matrix-js-sdk";
import { artifactIdentifier, documentTitle } from "@/lib/artifacts/document";
import { appendArtifactRefs, ARTIFACT_REFS_FIELD, type ArtifactRef, QUIET_FIELD } from "@/lib/artifacts/refs";
import { artifactSizeError, sendArtifactVersion } from "./fabrium-artifact";

/** What the agent reads when a user asks it to change a document. */
export const documentRequest = (identifier: string, prompt: string) => `For the document \`${identifier}\`: ${prompt}`;

/** A text message that wakes `agent`, or nobody when it is null. */
export function agentMessage(body: string, agent: string | null | undefined): Record<string, unknown> {
  return {
    msgtype: "m.text",
    body,
    ...(agent === null ? { [QUIET_FIELD]: true } : agent ? { "m.mentions": { user_ids: [agent] } } : {}),
  };
}

/**
 * A comment that is sent at once. Its text comes before the reference, so a notification shows
 * it first. `mentions` get a notification; `quiet` wakes no agent.
 */
export const commentMessage = (
  text: string,
  ref: ArtifactRef,
  { mentions, quiet }: { mentions: readonly string[]; quiet: boolean },
): Record<string, unknown> => ({
  msgtype: "m.text",
  body: appendArtifactRefs(text, [ref]),
  [ARTIFACT_REFS_FIELD]: [ref],
  ...(mentions.length > 0 ? { "m.mentions": { user_ids: [...new Set(mentions)] } } : {}),
  ...(quiet ? { [QUIET_FIELD]: true } : {}),
});

async function send(client: MatrixClient, roomId: string, threadId: string | null, content: Record<string, unknown>) {
  return (await client.sendMessage(roomId, threadId, content as never)).event_id;
}

/** Asks an agent to write a document in a new thread. Returns the thread. */
export const startDocumentRequest = (client: MatrixClient, roomId: string, prompt: string, agent: string) =>
  send(client, roomId, null, agentMessage(`Write a document: ${prompt}`, agent));

/**
 * Saves a document the user wrote: a thread for it in the room, which wakes no agent, and its
 * first version. `threadId` is the thread an earlier try made, reported by `onThread`.
 */
export async function createDocument(
  client: MatrixClient,
  roomId: string,
  text: string,
  { threadId, onThread }: { threadId?: string; onThread: (threadId: string) => void },
): Promise<{ threadId: string; identifier: string }> {
  const title = documentTitle(text);
  const identifier = artifactIdentifier(title);
  // Before the thread: a document that cannot be saved must not leave an empty one in the room.
  const tooLarge = artifactSizeError(text);
  if (tooLarge) throw new Error(tooLarge);
  if (!threadId) {
    threadId = await send(client, roomId, null, agentMessage(`Document: ${title}`, null));
    onThread(threadId);
  }
  await sendArtifactVersion(client, roomId, threadId, { identifier, kind: "markdown", title, text });
  return { threadId, identifier };
}

/** Sends a request about a saved document in its thread. */
export const askAboutDocument = (
  client: MatrixClient,
  roomId: string,
  threadId: string,
  identifier: string,
  prompt: string,
  agent: string,
) => send(client, roomId, threadId, agentMessage(documentRequest(identifier, prompt), agent));
