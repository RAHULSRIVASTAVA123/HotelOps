import { redirect } from "next/navigation";
import { inArray } from "drizzle-orm";

import { getActor } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from "@/lib/demo";

import { LoginForm, type DemoAccount } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ signedOut?: string; demo?: string }>;
}) {
  const actor = await getActor();
  if (actor?.membership) {
    redirect(actor.membership.role === "resident" ? "/portal" : "/app");
  }

  const params = await searchParams;

  // The demo panel only appears when the seeded accounts actually exist, so a
  // fresh deployment does not advertise credentials that would not work.
  const db = await getDb();
  const seeded = await db
    .select({ email: users.email })
    .from(users)
    .where(
      inArray(
        users.email,
        DEMO_ACCOUNTS.map((account) => account.email),
      ),
    );

  const seededEmails = new Set(seeded.map((row) => row.email));
  const demoAccounts: DemoAccount[] = DEMO_ACCOUNTS.filter((account) =>
    seededEmails.has(account.email),
  ).map((account) => ({
    label: account.label,
    role: account.roleLabel,
    email: account.email,
    password: DEMO_PASSWORD,
    description: account.description,
  }));

  return <LoginForm demoAccounts={demoAccounts} signedOut={params.signedOut === "1"} />;
}
