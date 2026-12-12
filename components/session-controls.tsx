"use client";

import { SubmitButton } from "@/components/ui/form";
import { revokeOtherSessionsAction } from "@/lib/actions/auth";

export function RevokeSessionsButton() {
  return (
    <form action={revokeOtherSessionsAction}>
      <SubmitButton variant="secondary" size="sm" pendingLabel="Ending…">
        End every other session
      </SubmitButton>
    </form>
  );
}
