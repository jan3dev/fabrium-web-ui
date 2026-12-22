import { useEffect, useState } from "react";
import { getAccess } from "../client/fabrium-api";

/**
 * Whether the instance has a GitHub App for VMs (`github_app` of `GET /access`), for the VM credential
 * dialogs. It asks each time `enabled` turns true; until the answer, and on a failure, it is false.
 */
export function useGithubApp(enabled: boolean): boolean {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    getAccess().then(
      (access) => {
        if (current) setAvailable(access.github_app === true);
      },
      () => {
        if (current) setAvailable(false);
      },
    );
    return () => {
      current = false;
    };
  }, [enabled]);

  return available;
}
