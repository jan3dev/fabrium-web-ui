import { ClientEvent } from "matrix-js-sdk";
import { useSyncExternalStore } from "react";
import { MatrixClientPeg } from "../client/peg";

function subscribe(cb: () => void): () => void {
  const client = MatrixClientPeg.safeGet();
  const unsubPeg = MatrixClientPeg.subscribe(cb);
  client?.on(ClientEvent.Sync, cb);
  return () => {
    unsubPeg();
    client?.off(ClientEvent.Sync, cb);
  };
}

/**
 * False from a page load until the first sync result, cached or from the
 * server, has put the rooms in the client. Until then a room that is missing is
 * not yet known to be missing: show a placeholder, not its ID or an empty list.
 * Stays true afterwards, through sync errors and reconnects.
 */
export function useRoomsLoaded(): boolean {
  return useSyncExternalStore(
    subscribe,
    // The sync state is null only before the first result.
    () => MatrixClientPeg.safeGet()?.getSyncState?.() !== null,
    () => true,
  );
}
