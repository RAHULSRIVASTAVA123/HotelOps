import { randomBytes } from "node:crypto";

import { and, asc, count, desc, eq, inArray, like, or, sql } from "drizzle-orm";
import { z } from "zod";

import { hashPassword } from "@/lib/auth/password";
import type { DbHandle } from "@/lib/db/client";
import {
  allocations,
  beds,
  memberships,
  properties,
  residentDocuments,
  residents,
  rooms,
  stayEvents,
  users,
} from "@/lib/db/schema";
import {
  BILLING_CYCLES,
  DOCUMENT_KINDS,
  HOLDING_ALLOCATION_STATUSES,
  RESIDENT_STATUSES,
  VERIFICATION_STATUSES,
  type DocumentKind,
  type ResidentStatus,
  type VerificationStatus,
} from "@/lib/domain/enums";
import { parseAmountToPaise } from "@/lib/domain/money";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";

import { fieldErrorsFrom } from "./accounts";
import { recordAudit } from "./audit";
import {
  assertProperty,
  contextToday,
  hasPerm,
  requirePerm,
  withTransaction,
  type ServiceContext,
} from "./context";
import { balancesFor, postLedgerEntry, type ResidentBalance } from "./ledger";
import { nextResidentCode } from "./numbering";

export type Resident = typeof residents.$inferSelect;
export type ResidentDocument = typeof residentDocuments.$inferSelect;

/** Identity documents are capped so one upload cannot fill the database. */
export const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
export const ALLOWED_DOCUMENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
];

const money = z
  .string()
  .trim()
  .transform((value) => (value === "" ? 0 : parseAmountToPaise(value)))
  .refine((value): value is number => value !== null && value >= 0, "Enter a valid amount");

const optionalMoney = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === undefined || value === "" ? 0 : parseAmountToPaise(value)))
  .refine((value): value is number => value !== null, "Enter a valid amount");

export const residentSchema = z.object({
  propertyId: z.string().uuid(),
  name: z.string().trim().min(2, "Enter the resident's name").max(120),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9+\-\s()]{8,20}$/, "Enter a valid phone number"),
  email: z.string().trim().toLowerCase().email("Enter a valid email").optional().or(z.literal("")),
  gender: z.string().trim().max(30).optional().or(z.literal("")),
  dateOfBirth: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date picker")
    .optional()
    .or(z.literal("")),
  permanentAddress: z.string().trim().max(400).optional().or(z.literal("")),
  emergencyContactName: z.string().trim().max(120).optional().or(z.literal("")),
  emergencyContactPhone: z
    .string()
    .trim()
    .regex(/^[0-9+\-\s()]{8,20}$/, "Enter a valid phone number")
    .optional()
    .or(z.literal("")),
  emergencyContactRelation: z.string().trim().max(60).optional().or(z.literal("")),
  rentPaise: money,
  depositPaise: money,
  billingCycle: z.enum(BILLING_CYCLES),
  openingBalancePaise: optionalMoney,
  openingBalanceNote: z.string().trim().max(200).optional().or(z.literal("")),
  joinedAt: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date picker")
    .optional()
    .or(z.literal("")),
});

export type ResidentInput = z.input<typeof residentSchema>;

function normalisePhone(phone: string): string {
  return phone.replace(/[^\d]/g, "").slice(-10);
}

/**
 * Looks for a resident who is probably the same person, so an interrupted
 * onboarding is resumed instead of duplicated (FR-04).
 */
export async function findPossibleDuplicate(
  db: DbHandle,
  orgId: string,
  phone: string,
  email?: string | null,
): Promise<{ id: string; name: string; code: string; status: ResidentStatus } | null> {
  const digits = normalisePhone(phone);
  const conditions = [
    sql`regexp_replace(${residents.phone}, '[^0-9]', '', 'g') like ${`%${digits}`}`,
  ];
  if (email) conditions.push(eq(residents.email, email));

  const [row] = await db
    .select({
      id: residents.id,
      name: residents.name,
      code: residents.code,
      status: residents.status,
    })
    .from(residents)
    .where(and(eq(residents.orgId, orgId), or(...conditions)))
    .orderBy(desc(residents.createdAt))
    .limit(1);

  return row ?? null;
}

export interface CreateResidentOptions {
  /** Set when the operator has reviewed the duplicate warning and continued. */
  allowDuplicate?: boolean;
  importId?: string;
  initialStatus?: ResidentStatus;
}

export async function createResident(
  ctx: ServiceContext,
  input: ResidentInput,
  options: CreateResidentOptions = {},
): Promise<Resident> {
  requirePerm(ctx, "resident:create");

  const parsed = residentSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;
  assertProperty(ctx, data.propertyId);

  if (!options.allowDuplicate) {
    const duplicate = await findPossibleDuplicate(
      ctx.db,
      ctx.actor.orgId,
      data.phone,
      data.email || null,
    );
    if (duplicate) {
      throw new ConflictError(
        `${duplicate.name} (${duplicate.code}) already has a record with this phone or email. Open that record, or confirm you want a second one.`,
        { residentId: duplicate.id, code: duplicate.code, name: duplicate.name },
      );
    }
  }

  return withTransaction(ctx, async (tx) => {
    const code = await nextResidentCode(tx.db, ctx.actor.orgId);

    const [resident] = await tx.db
      .insert(residents)
      .values({
        orgId: ctx.actor.orgId,
        propertyId: data.propertyId,
        code,
        name: data.name,
        phone: data.phone,
        email: data.email || null,
        gender: data.gender || null,
        dateOfBirth: data.dateOfBirth || null,
        permanentAddress: data.permanentAddress || null,
        emergencyContactName: data.emergencyContactName || null,
        emergencyContactPhone: data.emergencyContactPhone || null,
        emergencyContactRelation: data.emergencyContactRelation || null,
        rentPaise: data.rentPaise,
        depositPaise: data.depositPaise,
        billingCycle: data.billingCycle,
        openingBalancePaise: data.openingBalancePaise,
        openingBalanceNote: data.openingBalanceNote || null,
        joinedAt: data.joinedAt || null,
        status: options.initialStatus ?? "onboarding",
        onboardingStep: "documents",
        importId: options.importId ?? null,
        createdBy: ctx.actor.userId,
      })
      .returning();

    // An opening balance carried over from a spreadsheet starts the ledger, and
    // its provenance is recorded with it (FR-05).
    if (data.openingBalancePaise !== 0) {
      await postLedgerEntry(tx, {
        residentId: resident.id,
        propertyId: resident.propertyId,
        type: "opening_balance",
        description: data.openingBalanceNote || "Opening balance carried forward",
        debitPaise: data.openingBalancePaise > 0 ? data.openingBalancePaise : 0,
        creditPaise: data.openingBalancePaise < 0 ? -data.openingBalancePaise : 0,
        sourceTable: "residents",
        sourceId: resident.id,
        reason: data.openingBalanceNote || "Migrated balance",
      });
    }

    await tx.db.insert(stayEvents).values({
      orgId: ctx.actor.orgId,
      residentId: resident.id,
      type: options.importId ? "imported" : "profile_created",
      note: options.importId ? "Created from spreadsheet import" : "Profile created",
      actorUserId: ctx.actor.userId,
    });

    await recordAudit(tx, {
      action: options.importId ? "resident.imported" : "resident.created",
      entity: "resident",
      entityId: resident.id,
      propertyId: resident.propertyId,
      after: {
        code: resident.code,
        name: resident.name,
        rentPaise: resident.rentPaise,
        depositPaise: resident.depositPaise,
        openingBalancePaise: resident.openingBalancePaise,
      },
    });

    return resident;
  });
}

export const residentUpdateSchema = residentSchema.omit({
  propertyId: true,
  openingBalancePaise: true,
  openingBalanceNote: true,
});

export type ResidentUpdateInput = z.input<typeof residentUpdateSchema>;

export async function updateResident(
  ctx: ServiceContext,
  residentId: string,
  input: ResidentUpdateInput,
): Promise<Resident> {
  requirePerm(ctx, "resident:update");
  const existing = await loadResident(ctx, residentId);

  const parsed = residentUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  return withTransaction(ctx, async (tx) => {
    const [resident] = await tx.db
      .update(residents)
      .set({
        name: data.name,
        phone: data.phone,
        email: data.email || null,
        gender: data.gender || null,
        dateOfBirth: data.dateOfBirth || null,
        permanentAddress: data.permanentAddress || null,
        emergencyContactName: data.emergencyContactName || null,
        emergencyContactPhone: data.emergencyContactPhone || null,
        emergencyContactRelation: data.emergencyContactRelation || null,
        rentPaise: data.rentPaise,
        depositPaise: data.depositPaise,
        billingCycle: data.billingCycle,
        joinedAt: data.joinedAt || null,
      })
      .where(eq(residents.id, residentId))
      .returning();

    await recordAudit(tx, {
      action: "resident.updated",
      entity: "resident",
      entityId: residentId,
      propertyId: existing.propertyId,
      before: {
        name: existing.name,
        phone: existing.phone,
        rentPaise: existing.rentPaise,
        depositPaise: existing.depositPaise,
      },
      after: {
        name: resident.name,
        phone: resident.phone,
        rentPaise: resident.rentPaise,
        depositPaise: resident.depositPaise,
      },
    });

    return resident;
  });
}

export async function loadResident(ctx: ServiceContext, residentId: string): Promise<Resident> {
  const [resident] = await ctx.db
    .select()
    .from(residents)
    .where(and(eq(residents.id, residentId), eq(residents.orgId, ctx.actor.orgId)))
    .limit(1);

  if (!resident) throw new NotFoundError("That resident no longer exists.");

  // A resident reading their own record does not need property-wide access.
  if (ctx.actor.residentId === resident.id) return resident;

  requirePerm(ctx, "resident:read");
  assertProperty(ctx, resident.propertyId);
  return resident;
}

export const verificationSchema = z.object({
  status: z.enum(VERIFICATION_STATUSES),
  note: z.string().trim().max(240).optional().or(z.literal("")),
});

/**
 * Records the outcome of document verification. A failed check can be retried:
 * the status simply moves back to pending with the reason kept (FR-04).
 */
export async function setVerificationStatus(
  ctx: ServiceContext,
  residentId: string,
  input: z.input<typeof verificationSchema>,
): Promise<void> {
  requirePerm(ctx, "resident:verify");
  const resident = await loadResident(ctx, residentId);

  const parsed = verificationSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Choose a verification outcome.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  if (data.status === "failed" && !data.note) {
    throw new ValidationError("Say why verification failed so the resident can fix it.", {
      note: "A reason is required when verification fails.",
    });
  }

  await withTransaction(ctx, async (tx) => {
    await tx.db
      .update(residents)
      .set({ verificationStatus: data.status, verificationNote: data.note || null })
      .where(eq(residents.id, residentId));

    await tx.db.insert(stayEvents).values({
      orgId: ctx.actor.orgId,
      residentId,
      type: "verification_updated",
      note: `${data.status}${data.note ? `: ${data.note}` : ""}`,
      actorUserId: ctx.actor.userId,
    });

    await recordAudit(tx, {
      action: "resident.verification_updated",
      entity: "resident",
      entityId: residentId,
      propertyId: resident.propertyId,
      reason: data.note || null,
      before: { verificationStatus: resident.verificationStatus },
      after: { verificationStatus: data.status },
    });
  });
}

/** Records the resident's acceptance of the agreement and house rules. */
export async function recordAgreementAcceptance(
  ctx: ServiceContext,
  residentId: string,
): Promise<void> {
  const resident = await loadResident(ctx, residentId);
  if (ctx.actor.residentId !== residentId) requirePerm(ctx, "resident:update");
  if (resident.agreementAcceptedAt) return;

  await withTransaction(ctx, async (tx) => {
    await tx.db
      .update(residents)
      .set({ agreementAcceptedAt: ctx.now })
      .where(eq(residents.id, residentId));
    await tx.db.insert(stayEvents).values({
      orgId: ctx.actor.orgId,
      residentId,
      type: "documents_submitted",
      note: "Agreement accepted",
      actorUserId: ctx.actor.userId,
    });
    await recordAudit(tx, {
      action: "resident.agreement_accepted",
      entity: "resident",
      entityId: residentId,
      propertyId: resident.propertyId,
      after: { agreementAcceptedAt: ctx.now },
    });
  });
}

/* ------------------------------------------------------------------ *
 * Documents
 * ------------------------------------------------------------------ */

export interface DocumentUpload {
  kind: DocumentKind;
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
}

export async function addResidentDocument(
  ctx: ServiceContext,
  residentId: string,
  upload: DocumentUpload,
): Promise<ResidentDocument> {
  const resident = await loadResident(ctx, residentId);
  const isSelf = ctx.actor.residentId === residentId;
  if (!isSelf) requirePerm(ctx, "resident:document:manage");

  if (!DOCUMENT_KINDS.includes(upload.kind)) {
    throw new ValidationError("Choose a document type.", { kind: "Unknown document type." });
  }
  if (upload.bytes.byteLength === 0) {
    throw new ValidationError("Choose a file to upload.", { file: "No file selected." });
  }
  if (upload.bytes.byteLength > MAX_DOCUMENT_BYTES) {
    throw new ValidationError("That file is larger than 2 MB.", {
      file: "Use a file under 2 MB.",
    });
  }
  if (!ALLOWED_DOCUMENT_TYPES.includes(upload.mimeType)) {
    throw new ValidationError("Upload a JPG, PNG, WebP or PDF file.", {
      file: "That file type is not accepted.",
    });
  }

  return withTransaction(ctx, async (tx) => {
    const [document] = await tx.db
      .insert(residentDocuments)
      .values({
        orgId: ctx.actor.orgId,
        residentId,
        kind: upload.kind,
        fileName: upload.fileName.slice(0, 200),
        mimeType: upload.mimeType,
        sizeBytes: upload.bytes.byteLength,
        content: Buffer.from(upload.bytes).toString("base64"),
        uploadedBy: ctx.actor.userId,
      })
      .returning();

    await tx.db
      .update(residents)
      .set({ onboardingStep: "verification" })
      .where(and(eq(residents.id, residentId), eq(residents.onboardingStep, "documents")));

    await tx.db.insert(stayEvents).values({
      orgId: ctx.actor.orgId,
      residentId,
      type: "documents_submitted",
      note: `${upload.kind} uploaded`,
      actorUserId: ctx.actor.userId,
    });

    await recordAudit(tx, {
      action: "resident.document_added",
      entity: "resident_document",
      entityId: document.id,
      propertyId: resident.propertyId,
      after: { kind: document.kind, fileName: document.fileName, sizeBytes: document.sizeBytes },
    });

    return document;
  });
}

export async function listResidentDocuments(
  ctx: ServiceContext,
  residentId: string,
): Promise<Omit<ResidentDocument, "content">[]> {
  const resident = await loadResident(ctx, residentId);
  if (ctx.actor.residentId !== residentId) {
    requirePerm(ctx, "resident:document:read");
    assertProperty(ctx, resident.propertyId);
  }

  return ctx.db
    .select({
      id: residentDocuments.id,
      orgId: residentDocuments.orgId,
      residentId: residentDocuments.residentId,
      kind: residentDocuments.kind,
      fileName: residentDocuments.fileName,
      mimeType: residentDocuments.mimeType,
      sizeBytes: residentDocuments.sizeBytes,
      verificationStatus: residentDocuments.verificationStatus,
      verifiedBy: residentDocuments.verifiedBy,
      verifiedAt: residentDocuments.verifiedAt,
      uploadedBy: residentDocuments.uploadedBy,
      createdAt: residentDocuments.createdAt,
    })
    .from(residentDocuments)
    .where(eq(residentDocuments.residentId, residentId))
    .orderBy(desc(residentDocuments.createdAt));
}

/**
 * Returns the file itself. Authorisation happens here rather than in the route,
 * so a guessed document id is not enough to read someone's identity proof.
 */
export async function readResidentDocument(
  ctx: ServiceContext,
  documentId: string,
): Promise<{ fileName: string; mimeType: string; bytes: Buffer }> {
  const [document] = await ctx.db
    .select()
    .from(residentDocuments)
    .where(
      and(eq(residentDocuments.id, documentId), eq(residentDocuments.orgId, ctx.actor.orgId)),
    )
    .limit(1);

  if (!document) throw new NotFoundError("That document no longer exists.");

  const resident = await loadResident(ctx, document.residentId);
  if (ctx.actor.residentId !== document.residentId) {
    requirePerm(ctx, "resident:document:read");
    assertProperty(ctx, resident.propertyId);
  }

  await recordAudit(ctx, {
    action: "resident.document_viewed",
    entity: "resident_document",
    entityId: document.id,
    propertyId: resident.propertyId,
  });

  return {
    fileName: document.fileName,
    mimeType: document.mimeType,
    bytes: Buffer.from(document.content, "base64"),
  };
}

export async function setDocumentVerification(
  ctx: ServiceContext,
  documentId: string,
  status: VerificationStatus,
): Promise<void> {
  requirePerm(ctx, "resident:verify");

  const [document] = await ctx.db
    .select({
      id: residentDocuments.id,
      residentId: residentDocuments.residentId,
      kind: residentDocuments.kind,
      verificationStatus: residentDocuments.verificationStatus,
    })
    .from(residentDocuments)
    .where(and(eq(residentDocuments.id, documentId), eq(residentDocuments.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!document) throw new NotFoundError("That document no longer exists.");

  const resident = await loadResident(ctx, document.residentId);

  await withTransaction(ctx, async (tx) => {
    await tx.db
      .update(residentDocuments)
      .set({
        verificationStatus: status,
        verifiedBy: ctx.actor.userId,
        verifiedAt: ctx.now,
      })
      .where(eq(residentDocuments.id, documentId));

    await recordAudit(tx, {
      action: "resident.document_verified",
      entity: "resident_document",
      entityId: documentId,
      propertyId: resident.propertyId,
      before: { verificationStatus: document.verificationStatus },
      after: { verificationStatus: status },
    });
  });
}

/* ------------------------------------------------------------------ *
 * Portal access
 * ------------------------------------------------------------------ */

export interface PortalInviteResult {
  email: string;
  temporaryPassword: string | null;
  alreadyLinked: boolean;
}

/**
 * Gives a resident access to their own portal (FR-15). Mail delivery is not
 * configured in this build, so the temporary password is shown to the staff
 * member once.
 */
export async function inviteResidentToPortal(
  ctx: ServiceContext,
  residentId: string,
): Promise<PortalInviteResult> {
  requirePerm(ctx, "resident:invite");
  const resident = await loadResident(ctx, residentId);

  if (!resident.email) {
    throw new ValidationError("Add an email address to the resident before inviting them.", {
      email: "An email address is required for portal access.",
    });
  }
  if (resident.userId) {
    return { email: resident.email, temporaryPassword: null, alreadyLinked: true };
  }

  return withTransaction(ctx, async (tx) => {
    const [existingUser] = await tx.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, resident.email!))
      .limit(1);

    let userId = existingUser?.id;
    let temporaryPassword: string | null = null;

    if (!userId) {
      temporaryPassword = `${randomBytes(5).toString("base64url")}-${randomBytes(4).toString("base64url")}`;
      const [created] = await tx.db
        .insert(users)
        .values({
          email: resident.email!,
          name: resident.name,
          phone: resident.phone,
          passwordHash: await hashPassword(temporaryPassword),
        })
        .returning({ id: users.id });
      userId = created.id;
    }

    await tx.db.insert(memberships).values({
      userId,
      orgId: ctx.actor.orgId,
      role: "resident",
      allProperties: false,
      invitedBy: ctx.actor.userId,
      invitedAt: ctx.now,
      acceptedAt: ctx.now,
    });

    await tx.db.update(residents).set({ userId }).where(eq(residents.id, residentId));

    await tx.db.insert(stayEvents).values({
      orgId: ctx.actor.orgId,
      residentId,
      type: "portal_invited",
      note: `Portal access sent to ${resident.email}`,
      actorUserId: ctx.actor.userId,
    });

    await recordAudit(tx, {
      action: "resident.portal_invited",
      entity: "resident",
      entityId: residentId,
      propertyId: resident.propertyId,
      after: { email: resident.email },
    });

    return { email: resident.email!, temporaryPassword, alreadyLinked: false };
  });
}

/* ------------------------------------------------------------------ *
 * Listing and detail
 * ------------------------------------------------------------------ */

export interface ResidentListFilters {
  propertyIds?: string[];
  status?: ResidentStatus | "all" | "dues";
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface ResidentListRow {
  id: string;
  code: string;
  name: string;
  phone: string;
  email: string | null;
  status: ResidentStatus;
  verificationStatus: VerificationStatus;
  propertyId: string;
  propertyName: string;
  rentPaise: number;
  depositPaise: number;
  joinedAt: string | null;
  roomCode: string | null;
  bedLabel: string | null;
  allocationStatus: string | null;
  balance: ResidentBalance;
}

export async function listResidents(
  ctx: ServiceContext,
  filters: ResidentListFilters = {},
): Promise<{ rows: ResidentListRow[]; total: number; page: number; pageSize: number }> {
  requirePerm(ctx, "resident:read");

  const scope = filters.propertyIds?.length
    ? filters.propertyIds.filter((id) => ctx.actor.propertyIds.includes(id))
    : ctx.actor.propertyIds;

  const page = Math.max(filters.page ?? 1, 1);
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 5), 100);

  if (scope.length === 0) {
    return { rows: [], total: 0, page, pageSize };
  }

  const conditions = [eq(residents.orgId, ctx.actor.orgId), inArray(residents.propertyId, scope)];

  if (filters.status && filters.status !== "all" && filters.status !== "dues") {
    conditions.push(eq(residents.status, filters.status));
  }
  if (filters.search) {
    const term = `%${filters.search.toLowerCase()}%`;
    conditions.push(
      or(
        sql`lower(${residents.name}) like ${term}`,
        sql`lower(${residents.code}) like ${term}`,
        like(residents.phone, `%${filters.search.replace(/[^\d]/g, "")}%`),
        sql`lower(coalesce(${residents.email}, '')) like ${term}`,
      )!,
    );
  }

  const [{ total }] = await ctx.db
    .select({ total: count() })
    .from(residents)
    .where(and(...conditions));

  const rows = await ctx.db
    .select({
      id: residents.id,
      code: residents.code,
      name: residents.name,
      phone: residents.phone,
      email: residents.email,
      status: residents.status,
      verificationStatus: residents.verificationStatus,
      propertyId: residents.propertyId,
      propertyName: properties.name,
      rentPaise: residents.rentPaise,
      depositPaise: residents.depositPaise,
      joinedAt: residents.joinedAt,
      roomCode: rooms.code,
      bedLabel: beds.label,
      allocationStatus: allocations.status,
    })
    .from(residents)
    .innerJoin(properties, eq(properties.id, residents.propertyId))
    .leftJoin(
      allocations,
      and(
        eq(allocations.residentId, residents.id),
        inArray(allocations.status, HOLDING_ALLOCATION_STATUSES),
      ),
    )
    .leftJoin(beds, eq(beds.id, allocations.bedId))
    .leftJoin(rooms, eq(rooms.id, beds.roomId))
    .where(and(...conditions))
    .orderBy(asc(residents.name))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const balances = await balancesFor(
    ctx.db,
    rows.map((row) => row.id),
  );

  const withBalances: ResidentListRow[] = rows.map((row) => ({
    ...row,
    balance: balances.get(row.id) ?? { residentId: row.id, duesPaise: 0, depositHeldPaise: 0 },
  }));

  // The dues view is a filter on a computed figure, so it is applied after the
  // balances are loaded rather than in SQL.
  if (filters.status === "dues") {
    const onlyDues = withBalances.filter((row) => row.balance.duesPaise > 0);
    return { rows: onlyDues, total: onlyDues.length, page, pageSize };
  }

  return { rows: withBalances, total: Number(total), page, pageSize };
}

export interface ResidentDetail {
  resident: Resident;
  propertyName: string;
  propertyId: string;
  roomCode: string | null;
  bedLabel: string | null;
  allocationId: string | null;
  allocationStatus: string | null;
  allocationStart: string | null;
  holdExpiresAt: Date | null;
  balance: ResidentBalance;
}

export async function getResidentDetail(
  ctx: ServiceContext,
  residentId: string,
): Promise<ResidentDetail> {
  const resident = await loadResident(ctx, residentId);

  const [row] = await ctx.db
    .select({
      propertyName: properties.name,
      roomCode: rooms.code,
      bedLabel: beds.label,
      allocationId: allocations.id,
      allocationStatus: allocations.status,
      allocationStart: allocations.startDate,
      holdExpiresAt: allocations.holdExpiresAt,
    })
    .from(residents)
    .innerJoin(properties, eq(properties.id, residents.propertyId))
    .leftJoin(
      allocations,
      and(
        eq(allocations.residentId, residents.id),
        inArray(allocations.status, HOLDING_ALLOCATION_STATUSES),
      ),
    )
    .leftJoin(beds, eq(beds.id, allocations.bedId))
    .leftJoin(rooms, eq(rooms.id, beds.roomId))
    .where(eq(residents.id, residentId))
    .limit(1);

  const balances = await balancesFor(ctx.db, [residentId]);

  return {
    resident,
    propertyId: resident.propertyId,
    propertyName: row?.propertyName ?? "",
    roomCode: row?.roomCode ?? null,
    bedLabel: row?.bedLabel ?? null,
    allocationId: row?.allocationId ?? null,
    allocationStatus: row?.allocationStatus ?? null,
    allocationStart: row?.allocationStart ?? null,
    holdExpiresAt: row?.holdExpiresAt ?? null,
    balance: balances.get(residentId) ?? { residentId, duesPaise: 0, depositHeldPaise: 0 },
  };
}

export async function listStayEvents(ctx: ServiceContext, residentId: string) {
  await loadResident(ctx, residentId);
  return ctx.db
    .select({
      id: stayEvents.id,
      type: stayEvents.type,
      note: stayEvents.note,
      meta: stayEvents.meta,
      occurredAt: stayEvents.occurredAt,
      actorName: users.name,
    })
    .from(stayEvents)
    .leftJoin(users, eq(users.id, stayEvents.actorUserId))
    .where(eq(stayEvents.residentId, residentId))
    .orderBy(desc(stayEvents.occurredAt))
    .limit(60);
}

/** Residents who can still be allocated a bed, for the allocation picker. */
export async function listAllocatableResidents(ctx: ServiceContext, propertyId: string) {
  requirePerm(ctx, "resident:read");
  assertProperty(ctx, propertyId);

  return ctx.db
    .select({
      id: residents.id,
      code: residents.code,
      name: residents.name,
      status: residents.status,
      rentPaise: residents.rentPaise,
      verificationStatus: residents.verificationStatus,
    })
    .from(residents)
    .leftJoin(
      allocations,
      and(
        eq(allocations.residentId, residents.id),
        inArray(allocations.status, HOLDING_ALLOCATION_STATUSES),
      ),
    )
    .where(
      and(
        eq(residents.propertyId, propertyId),
        inArray(residents.status, ["onboarding", "reserved"]),
        sql`${allocations.id} is null`,
      ),
    )
    .orderBy(asc(residents.name));
}

/** Rejects an application without deleting the record. */
export async function rejectResident(
  ctx: ServiceContext,
  residentId: string,
  reason: string,
): Promise<void> {
  requirePerm(ctx, "resident:update");
  const resident = await loadResident(ctx, residentId);

  if (!reason.trim()) {
    throw new ValidationError("Give a reason for the rejection.", { reason: "A reason is required." });
  }
  if (resident.status === "active" || resident.status === "notice") {
    throw new ConflictError("This resident has moved in. Use notice and checkout instead.");
  }

  await withTransaction(ctx, async (tx) => {
    await tx.db
      .update(residents)
      .set({ status: "rejected", verificationNote: reason })
      .where(eq(residents.id, residentId));
    await tx.db.insert(stayEvents).values({
      orgId: ctx.actor.orgId,
      residentId,
      type: "verification_updated",
      note: `Application rejected: ${reason}`,
      actorUserId: ctx.actor.userId,
    });
    await recordAudit(tx, {
      action: "resident.rejected",
      entity: "resident",
      entityId: residentId,
      propertyId: resident.propertyId,
      reason,
      before: { status: resident.status },
      after: { status: "rejected" },
    });
  });
}

/** Arrivals and departures for the command centre (FR-16). */
export async function arrivalsAndDepartures(ctx: ServiceContext, propertyIds: string[]) {
  const today = contextToday(ctx);
  if (propertyIds.length === 0) return { arrivals: [], departures: [] };

  const arrivals = await ctx.db
    .select({
      residentId: residents.id,
      name: residents.name,
      code: residents.code,
      startDate: allocations.startDate,
      roomCode: rooms.code,
      bedLabel: beds.label,
      status: allocations.status,
      verificationStatus: residents.verificationStatus,
    })
    .from(allocations)
    .innerJoin(residents, eq(residents.id, allocations.residentId))
    .innerJoin(beds, eq(beds.id, allocations.bedId))
    .innerJoin(rooms, eq(rooms.id, beds.roomId))
    .where(
      and(
        inArray(allocations.propertyId, propertyIds),
        eq(allocations.status, "reserved"),
        sql`${allocations.startDate} <= ${today}`,
      ),
    )
    .orderBy(asc(allocations.startDate))
    .limit(25);

  const departures = await ctx.db
    .select({
      residentId: residents.id,
      name: residents.name,
      code: residents.code,
      roomCode: rooms.code,
      bedLabel: beds.label,
      status: residents.status,
    })
    .from(residents)
    .leftJoin(
      allocations,
      and(
        eq(allocations.residentId, residents.id),
        inArray(allocations.status, HOLDING_ALLOCATION_STATUSES),
      ),
    )
    .leftJoin(beds, eq(beds.id, allocations.bedId))
    .leftJoin(rooms, eq(rooms.id, beds.roomId))
    .where(and(inArray(residents.propertyId, propertyIds), eq(residents.status, "notice")))
    .orderBy(asc(residents.name))
    .limit(25);

  return { arrivals, departures };
}

/** Global search (FR-16) limited to the caller's property scope. */
export async function searchResidents(ctx: ServiceContext, term: string, limit = 8) {
  if (!hasPerm(ctx, "resident:read") || ctx.actor.propertyIds.length === 0) return [];
  const needle = `%${term.toLowerCase()}%`;

  return ctx.db
    .select({
      id: residents.id,
      code: residents.code,
      name: residents.name,
      status: residents.status,
      phone: residents.phone,
      roomCode: rooms.code,
      bedLabel: beds.label,
    })
    .from(residents)
    .leftJoin(
      allocations,
      and(
        eq(allocations.residentId, residents.id),
        inArray(allocations.status, HOLDING_ALLOCATION_STATUSES),
      ),
    )
    .leftJoin(beds, eq(beds.id, allocations.bedId))
    .leftJoin(rooms, eq(rooms.id, beds.roomId))
    .where(
      and(
        eq(residents.orgId, ctx.actor.orgId),
        inArray(residents.propertyId, ctx.actor.propertyIds),
        or(
          sql`lower(${residents.name}) like ${needle}`,
          sql`lower(${residents.code}) like ${needle}`,
          like(residents.phone, `%${term.replace(/[^\d]/g, "")}%`),
        )!,
      ),
    )
    .orderBy(asc(residents.name))
    .limit(limit);
}

export const RESIDENT_STATUS_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All" },
  ...RESIDENT_STATUSES.map((status) => ({ value: status, label: status.replace(/_/g, " ") })),
  { value: "dues", label: "With dues" },
];
