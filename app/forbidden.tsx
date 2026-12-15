import Link from "next/link";

export default function Forbidden() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-2xl font-semibold">Access denied</h1>
      <p className="text-sm text-ink-muted">
        This page is not available for your role. If you think you need access, contact your
        organisation administrator.
      </p>
      <Link href="/app" className="text-sm font-medium text-brand-text hover:underline">
        Return to overview
      </Link>
    </main>
  );
}
