import { Download, Plus, Wallet } from "lucide-react";

import { ConfirmActionForm } from "@/components/forms/common";
import { ExpenseForm } from "@/components/forms/finance-forms";
import { ButtonLink } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { FilterChips } from "@/components/ui/nav";
import { Pagination } from "@/components/ui/pagination";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { StatGrid, StatTile } from "@/components/ui/stat";
import { TBody, TD, TH, THead, TR, Table, TableEmpty, TableWrap } from "@/components/ui/table";
import { deleteExpenseAction } from "@/lib/actions/finance";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { monthBounds } from "@/lib/domain/billing";
import { formatIsoDate, todayIn } from "@/lib/domain/dates";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  type ExpenseCategory,
} from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { listExpenses } from "@/lib/services/expenses";
import { getProperty } from "@/lib/services/properties";

export const metadata = { title: "Expenses" };

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string; page?: string; from?: string; to?: string }>;
}) {
  const actor = await requireMember();
  const params = await searchParams;
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  const propertyId = actor.activePropertyId;
  if (!propertyId) {
    return <EmptyState title="No property selected" description="Choose a property first." />;
  }

  const page = Number(params.page ?? "1") || 1;
  const today = todayIn(actor.org.timezone);
  const month = monthBounds(today);
  const property = await getProperty(ctx, propertyId);

  const expenses = await listExpenses(ctx, {
    propertyIds: [propertyId],
    category: EXPENSE_CATEGORIES.includes(params.category as ExpenseCategory)
      ? (params.category as ExpenseCategory)
      : undefined,
    from: params.from,
    to: params.to,
    page,
  });

  const thisMonth = await listExpenses(ctx, {
    propertyIds: [propertyId],
    from: month.start,
    to: month.end,
    pageSize: 5,
  });

  const exportQuery = new URLSearchParams({ propertyId });
  if (params.category) exportQuery.set("category", params.category);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Finance"
        title="Expenses"
        description="What the property spends, by category. Expenses never touch a resident's ledger."
        actions={
          <>
            <ButtonLink href={`/api/exports/expenses?${exportQuery.toString()}`} variant="secondary">
              <Download className="h-4 w-4" aria-hidden="true" />
              Export CSV
            </ButtonLink>
            {hasPerm(ctx, "expense:manage") ? (
              <Modal
                trigger={
                  <>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Record expense
                  </>
                }
                triggerVariant="primary"
                triggerSize="md"
                title="Record an expense"
              >
                <ExpenseForm propertyId={propertyId} propertyName={property.name} today={today} />
              </Modal>
            ) : null}
          </>
        }
      />

      <StatGrid>
        <StatTile
          label="This month"
          value={formatPaise(thisMonth.sumPaise)}
          caption={`${formatIsoDate(month.start)} – ${formatIsoDate(month.end)}`}
        />
        <StatTile
          label="In this view"
          value={formatPaise(expenses.sumPaise)}
          caption={`${expenses.total} entries`}
        />
        {expenses.byCategory.slice(0, 2).map((row) => (
          <StatTile
            key={row.category}
            label={EXPENSE_CATEGORY_LABELS[row.category]}
            value={formatPaise(row.totalPaise)}
            caption="Largest categories in this view"
          />
        ))}
      </StatGrid>

      <Card>
        <CardHeader title="All expenses" description="Most recent first." />
        <div className="border-b border-line px-4 py-2.5 sm:px-5">
          <FilterChips
            param="category"
            basePath="/app/finance/expenses"
            activeValue={params.category}
            options={[
              { value: "", label: "All" },
              ...EXPENSE_CATEGORIES.map((category) => ({
                value: category,
                label: EXPENSE_CATEGORY_LABELS[category],
              })),
            ]}
          />
        </div>

        {expenses.rows.length === 0 ? (
          <EmptyState
            icon={<Wallet className="h-4 w-4" aria-hidden="true" />}
            title="Nothing recorded yet"
            description="Salaries, utilities, groceries and repairs recorded here feed the finance report."
          />
        ) : (
          <>
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>Date</TH>
                    <TH>Category</TH>
                    <TH>Paid to</TH>
                    <TH>Reference</TH>
                    <TH numeric>Amount</TH>
                    <TH>
                      <span className="sr-only">Actions</span>
                    </TH>
                  </TR>
                </THead>
                <TBody>
                  {expenses.rows.length === 0 ? (
                    <TableEmpty colSpan={6}>Nothing to show.</TableEmpty>
                  ) : (
                    expenses.rows.map((expense) => (
                      <TR key={expense.id}>
                        <TD>{formatIsoDate(expense.spentOn)}</TD>
                        <TD>{EXPENSE_CATEGORY_LABELS[expense.category]}</TD>
                        <TD>
                          {expense.vendor ?? "—"}
                          {expense.note ? (
                            <span className="block text-[0.75rem] text-ink-subtle">
                              {expense.note}
                            </span>
                          ) : null}
                        </TD>
                        <TD className="text-ink-muted">{expense.reference ?? "—"}</TD>
                        <TD numeric>{formatPaise(expense.amountPaise)}</TD>
                        <TD>
                          {hasPerm(ctx, "expense:manage") ? (
                            <Modal
                              trigger="Remove"
                              triggerSize="sm"
                              triggerVariant="ghost"
                              title="Remove this expense"
                              width="sm"
                            >
                              <ConfirmActionForm
                                action={deleteExpenseAction}
                                values={{ expenseId: expense.id }}
                                label="Remove expense"
                                variant="danger"
                                reasonLabel="Reason"
                                reasonRequired
                                reasonPlaceholder="Entered twice"
                                description="The entry is removed from reports and the reason is kept in the audit trail."
                              />
                            </Modal>
                          ) : null}
                        </TD>
                      </TR>
                    ))
                  )}
                </TBody>
              </Table>
            </TableWrap>
            <Pagination
              page={page}
              pageSize={expenses.pageSize}
              total={expenses.total}
              basePath="/app/finance/expenses"
              params={{ category: params.category }}
            />
          </>
        )}
      </Card>

      {expenses.byCategory.length > 0 ? (
        <Card>
          <CardHeader title="By category" description="Across the current filter." />
          <CardBody>
            <ul className="space-y-2">
              {expenses.byCategory.map((row) => {
                const share = expenses.sumPaise
                  ? Math.round((row.totalPaise / expenses.sumPaise) * 100)
                  : 0;
                return (
                  <li key={row.category} className="flex items-center gap-3">
                    <span className="w-40 shrink-0 text-[0.8125rem] text-ink-muted">
                      {EXPENSE_CATEGORY_LABELS[row.category]}
                    </span>
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted">
                      <span
                        className="block h-full rounded-full bg-brand"
                        style={{ width: `${share}%` }}
                      />
                    </span>
                    <span className="w-28 shrink-0 text-right text-[0.8125rem] tabular text-ink">
                      {formatPaise(row.totalPaise)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
