import { redirect } from "next/navigation";

import { getActor } from "@/lib/auth/context";

import { SignUpForm } from "./signup-form";

export const metadata = { title: "Create an organisation" };

export default async function SignUpPage() {
  const actor = await getActor();
  if (actor?.membership) {
    redirect(actor.membership.role === "resident" ? "/portal" : "/app");
  }

  return <SignUpForm />;
}
