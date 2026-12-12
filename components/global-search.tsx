"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";

/**
 * Global search across residents, rooms, invoices and receipts. Results are
 * scoped to the properties the signed-in person can see; the search page does
 * the authorisation, not this input.
 */
export function GlobalSearch() {
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typingElsewhere =
        target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      if (event.key === "/" && !typingElsewhere) {
        event.preventDefault();
        inputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        const query = inputRef.current?.value.trim();
        if (query) router.push(`/app/search?q=${encodeURIComponent(query)}`);
      }}
      className="relative"
    >
      <label htmlFor="global-search" className="sr-only">
        Search residents, rooms, invoices and receipts
      </label>
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle"
        aria-hidden="true"
      />
      <input
        ref={inputRef}
        id="global-search"
        name="q"
        type="search"
        placeholder="Search…"
        className="w-36 rounded-md border border-line bg-surface-subtle py-1.5 pl-8 pr-2 text-[0.8125rem] text-ink placeholder:text-ink-subtle focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30 sm:w-56"
      />
    </form>
  );
}
