import { NextResponse } from "next/server";

import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { isAppError } from "@/lib/errors";
import { actorFromSession, serviceContext } from "@/lib/services/context";
import { readResidentDocument } from "@/lib/services/residents";

/**
 * Serves a resident document.
 *
 * Authorisation happens in the service, not here, so a guessed id is not enough
 * to read someone's identity proof — and every successful read is written to
 * the audit trail.
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;

  try {
    const actor = await requireMember();
    const db = await getDb();
    const ctx = serviceContext(db, actorFromSession(actor));
    const document = await readResidentDocument(ctx, id);

    return new NextResponse(new Uint8Array(document.bytes), {
      headers: {
        "Content-Type": document.mimeType,
        "Content-Disposition": `inline; filename="${document.fileName.replace(/[^\w.\-]/g, "_")}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (isAppError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Document download failed", error);
    return NextResponse.json({ error: "Could not open that document." }, { status: 500 });
  }
}
