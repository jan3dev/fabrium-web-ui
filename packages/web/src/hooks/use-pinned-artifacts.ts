import { ClientEvent, type MatrixEvent } from "matrix-js-sdk";
import { useMemo, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { MatrixClientPeg } from "@/client/peg";
import { decodeArtifactPins, encodeArtifactPins, MAX_PINS, PinnedArtifactsType, togglePin } from "@/events/fabrium-artifact-pins";
import type { ArtifactPin } from "@/model/types";

const accountData = () => MatrixClientPeg.safeGet()?.getAccountData(PinnedArtifactsType as never) ?? null;

function subscribe(cb: () => void) {
  const client = MatrixClientPeg.safeGet();
  const onAccountData = (ev: MatrixEvent) => {
    if (ev.getType() === PinnedArtifactsType) cb();
  };
  client?.on(ClientEvent.AccountData, onAccountData);
  const unsubPeg = MatrixClientPeg.subscribe(cb);
  return () => {
    client?.off(ClientEvent.AccountData, onAccountData);
    unsubPeg();
  };
}

/** The artifacts the user pinned to their sidebar, in the order they pinned them. */
export function usePinnedArtifacts(): ArtifactPin[] {
  const event = useSyncExternalStore(subscribe, accountData, () => null);
  return useMemo(() => decodeArtifactPins(event?.getContent()), [event]);
}

/** How long a toggle waits for sync to echo its write before the next one may run. */
const ECHO_TIMEOUT_MS = 5000;

let queue: Promise<void> = Promise.resolve();

/** Pins `pin`, or unpins it if it is pinned. Toggles run one at a time, so two quick ones both land. */
export function toggleArtifactPin(pin: ArtifactPin): Promise<void> {
  queue = queue.then(() => toggleNow(pin));
  return queue;
}

async function toggleNow(pin: ArtifactPin): Promise<void> {
  const client = MatrixClientPeg.safeGet();
  if (!client) return;
  const next = togglePin(decodeArtifactPins(accountData()?.getContent()), pin);
  if (!next) {
    toast.error(`You can pin up to ${MAX_PINS} artifacts. Unpin one first.`);
    return;
  }
  // `setAccountData` only sends the request: the list read above changes when sync echoes the
  // write. The next toggle must read the echoed list, or it overwrites this one.
  let onEcho!: (ev: MatrixEvent) => void;
  const echoed = new Promise<void>((resolve) => {
    onEcho = (ev) => {
      if (ev.getType() === PinnedArtifactsType) resolve();
    };
  });
  client.on(ClientEvent.AccountData, onEcho);
  try {
    await client.setAccountData(PinnedArtifactsType as never, encodeArtifactPins(next) as never);
    await Promise.race([echoed, new Promise((resolve) => setTimeout(resolve, ECHO_TIMEOUT_MS))]);
  } catch {
    toast.error("Couldn't update your pinned artifacts. Try again.");
  } finally {
    client.off(ClientEvent.AccountData, onEcho);
  }
}
