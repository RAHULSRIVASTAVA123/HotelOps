import { Search } from "lucide-react";

/**
 * Plain GET form, so searching and filtering work without client JavaScript and
 * the result is a shareable URL.
 */
export function SearchForm({
  action,
  defaultValue,
  placeholder = "Search…",
  label = "Search",
  hidden = {},
}: {
  action: string;
  defaultValue?: string;
  placeholder?: string;
  label?: string;
  hidden?: Record<string, string | undefined>;
}) {
  return (
    <form action={action} role="search" className="relative flex items-center">
      {Object.entries(hidden).map(([name, value]) =>
        value ? <input key={name} type="hidden" name={name} value={value} /> : null,
      )}
      <label htmlFor={`search-${action}`} className="sr-only">
        {label}
      </label>
      <Search
        className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-ink-subtle"
        aria-hidden="true"
      />
      <input
        id={`search-${action}`}
        type="search"
        name="q"
        defaultValue={defaultValue}
        placeholder={placeholder}
        className="w-full rounded-md border border-line bg-surface py-1.5 pl-8 pr-3 text-[0.8125rem] text-ink placeholder:text-ink-subtle focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30 sm:w-64"
      />
    </form>
  );
}
