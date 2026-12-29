import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** The address as a link can hold it (`example.com` → `https://example.com`), or null when it is not one. */
export function linkAddress(typed: string): string | null {
  const url = typed.trim();
  if (!url || /\s/.test(url)) return null;
  // A heading in the same document.
  if (/^#./.test(url) || /^mailto:.+@/i.test(url)) return url;
  if (/^[^/:]+@[^/:]+\.[^/:]+$/.test(url)) return `mailto:${url}`;
  const typedScheme = /^https?:\/\//i.test(url);
  const full = typedScheme ? url : `https://${url}`;
  if (!URL.canParse(full)) return null;
  const { hostname } = new URL(full);
  return typedScheme || hostname.includes(".") ? full : null;
}

/** Asks for a link's address, in place of the browser's prompt, which some browsers block. */
export function LinkForm({
  href,
  onSave,
  onRemove,
}: {
  /** The address of the link under the caret; empty for a new link. */
  href: string;
  onSave: (href: string) => void;
  onRemove: () => void;
}) {
  const [typed, setTyped] = useState(href);
  const [invalid, setInvalid] = useState(false);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        // React sends it on to a form around the editor.
        e.stopPropagation();
        const next = linkAddress(typed);
        if (next) onSave(next);
        else setInvalid(true);
      }}
    >
      <Input
        aria-label="Link address"
        aria-invalid={invalid}
        placeholder="https://example.com"
        autoComplete="off"
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value);
          setInvalid(false);
        }}
      />
      {invalid ? (
        <p role="alert" className="text-caption1 text-accent-danger">
          Enter a web or email address.
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-1">
        {href ? (
          <>
            {/^https?:/i.test(href) ? (
              <Button asChild size="xs" variant="ghost">
                <a href={href} target="_blank" rel="noopener noreferrer">
                  Open
                </a>
              </Button>
            ) : null}
            <Button type="button" size="xs" variant="ghost" onClick={onRemove}>
              Remove
            </Button>
          </>
        ) : null}
        <Button type="submit" size="xs" disabled={!typed.trim()}>
          Save
        </Button>
      </div>
    </form>
  );
}
