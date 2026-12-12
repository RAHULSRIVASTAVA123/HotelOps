import { redirect } from "next/navigation";

import { getDb } from "@/lib/db";
import type { Database } from "@/lib/db/client";
import { actorFromSession, serviceContext, type ServiceContext } from "@/lib/services/context";
import { getResidentDetail, type ResidentDetail } from "@/lib/services/residents";

import { getActor, type Actor } from "./context";

export interface PortalSession {
  actor: Actor;
  ctx: ServiceContext;
  db: Database;
  detail: ResidentDetail;
  timezone: string;
}

/**
 * Loads the signed-in resident and their record. A resident account that is not
 * linked to a resident row has nothing to show, so it is sent back to sign-in
 * rather than shown an empty portal.
 */
export async function requireResident(): Promise<PortalSession> {
  const actor = await getActor();
  if (!actor || !actor.membership) redirect("/login");
  if (!actor.resident) redirect("/login?unlinked=1");

  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));
  const detail = await getResidentDetail(ctx, actor.resident.id);

  return {
    actor,
    ctx,
    db: db as Database,
    detail,
    timezone: actor.org?.timezone ?? "Asia/Kolkata",
  };
}
