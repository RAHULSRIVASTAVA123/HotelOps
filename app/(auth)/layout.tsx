import type { ReactNode } from "react";

import { BrandLink } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
          <BrandLink />
          <ThemeToggle />
        </div>
      </header>

      <main id="main" className="flex flex-1 items-start justify-center px-4 py-10 sm:py-14">
        <div className="w-full max-w-md">{children}</div>
      </main>

      <footer className="border-t border-line bg-surface px-4 py-4 text-center text-[0.75rem] text-ink-subtle">
        Sample data in the demo account is marked throughout and is not a real property.
      </footer>
    </div>
  );
}
