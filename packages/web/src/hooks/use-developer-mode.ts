import { useSyncExternalStore } from "react";

// Kept on this browser, like the theme (fabrium:theme:v1).
export const DEVELOPER_MODE_STORAGE_KEY = "fabrium:developer-mode:v1";

function readStored(): boolean {
  try {
    return localStorage.getItem(DEVELOPER_MODE_STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

let enabled = readStored();
const listeners = new Set<() => void>();

export function setDeveloperMode(on: boolean): void {
  try {
    localStorage.setItem(DEVELOPER_MODE_STORAGE_KEY, on ? "on" : "off");
  } catch {
    // Storage blocked: the choice still applies for this session.
  }
  enabled = on;
  for (const l of listeners) l();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Developer mode: raw tool input, output and markup in the timeline. Off by default. */
export function useDeveloperMode(): boolean {
  return useSyncExternalStore(subscribe, () => enabled, () => false);
}
