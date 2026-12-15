import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

import { parseCsv } from "@/lib/csv";

const ownerEmail = "owner@demo.hostelops.app";
const residentEmail = "resident@demo.hostelops.app";
const maintenanceEmail = "maintenance@demo.hostelops.app";
const password = "demo-access-2026";

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(email === residentEmail ? /\/portal$/ : /\/app$/, {
    timeout: 25_000,
  });
}

test("staff can sign in to the management dashboard", async ({ page }) => {
  await signIn(page, ownerEmail);

  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("link", { name: /Overview/ })).toBeVisible();
});

test("staff can allocate an available bed to an onboarding resident", async ({ page }) => {
  await signIn(page, ownerEmail);
  const propertySwitcher = page.getByLabel("Active property");
  const switchResponse = page.waitForResponse(
    (response) => response.request().method() === "POST",
  );
  await propertySwitcher.selectOption({ label: "Shanti Residency" });
  await switchResponse;
  await page.reload();
  const residencyId = await propertySwitcher
    .locator("option", { hasText: "Shanti Residency" })
    .getAttribute("value");
  expect(residencyId).toBeTruthy();
  await expect(propertySwitcher).toHaveValue(residencyId ?? "");
  await page.goto("/app/residents?status=onboarding");
  await page.locator("tbody a[href^='/app/residents/']").first().click();

  await page.getByRole("button", { name: "Reserve a bed" }).click();
  const dialog = page.getByRole("dialog", { name: "Reserve a bed" });
  await dialog.locator('select[name="bedId"]').selectOption({ index: 1 });
  await dialog.getByRole("button", { name: "Reserve bed" }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByText("Holding", { exact: false })).toBeVisible();
});

test("staff can record a payment", async ({ page }) => {
  await signIn(page, ownerEmail);
  await page.goto("/app/finance/payments");

  await page.getByRole("button", { name: "Record payment" }).click();
  const dialog = page.getByRole("dialog", { name: "Record a payment" });
  await dialog.getByLabel("Resident").selectOption({ index: 1 });
  await dialog.getByLabel("Amount received").fill("1");
  await dialog.getByRole("button", { name: "Record receipt" }).click();

  await expect(dialog.getByText(/Receipt .* recorded for/)).toBeVisible();
});

test("a resident can sign in to their own portal", async ({ page }) => {
  await signIn(page, residentEmail);

  await expect(page).toHaveURL(/\/portal$/);
  await expect(page.getByRole("heading", { name: "Hello, Aarav" })).toBeVisible();
  await expect(page.getByText("Your invoices", { exact: true })).toBeVisible();
});

test("maintenance receives a 403 on restricted management routes", async ({ page }) => {
  await signIn(page, maintenanceEmail);

  for (const route of [
    "/app/finance/invoices",
    "/app/finance/payments",
    "/app/residents",
    "/app/checkouts",
  ]) {
    const response = await page.goto(route);
    expect(response?.status(), route).toBe(403);
    await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
  }
});

test("expense and finance exports match the totals shown on screen", async ({ page }) => {
  await signIn(page, ownerEmail);
  await page.goto("/app/finance/expenses");

  const expensesCard = page.getByText("In this view", { exact: true }).locator("xpath=../..");
  const expenseDisplay = await expensesCard.locator("p").nth(1).innerText();
  const expenseDownloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export CSV" }).click();
  const expenseDownload = await expenseDownloadPromise;
  const expensePath = await expenseDownload.path();
  if (!expensePath) throw new Error("The expenses export did not create a file.");
  const expenseRows = parseCsv(await readFile(expensePath, "utf8")).rows;
  const exportedExpensesPaise = expenseRows.reduce(
    (total, row) => total + Math.round(Number(row.amount) * 100),
    0,
  );
  expect(exportedExpensesPaise).toBe(toPaise(expenseDisplay));

  await page.goto("/app/reports");
  const reportExpenseCard = page
    .getByRole("main")
    .getByText("Expenses", { exact: true })
    .first()
    .locator("xpath=../..");
  const reportExpenseDisplay = await reportExpenseCard.locator("p").nth(1).innerText();
  const financeDownloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export CSV" }).click();
  const financeDownload = await financeDownloadPromise;
  const financePath = await financeDownload.path();
  if (!financePath) throw new Error("The finance export did not create a file.");
  const financeRows = parseCsv(await readFile(financePath, "utf8")).rows;
  const exportedReportExpenses = financeRows.find((row) => row.measure === "Expenses");

  expect(exportedReportExpenses).toBeDefined();
  expect(Math.round(Number(exportedReportExpenses?.amount) * 100)).toBe(
    toPaise(reportExpenseDisplay),
  );
});

const responsiveRoutes = [
  "/app",
  "/app/announcements",
  "/app/checkouts",
  "/app/finance/expenses",
  "/app/finance/invoices",
  "/app/finance/payments",
  "/app/maintenance",
  "/app/reports",
  "/app/residents",
  "/app/rooms",
  "/app/search",
  "/app/staff",
  "/app/import",
  "/app/settings",
  "/app/settings/audit",
  "/app/settings/plan",
  "/app/settings/properties",
  "/app/settings/sessions",
];

for (const width of [375, 768]) {
  test(`management pages fit a ${width}px viewport`, async ({ page }) => {
    test.setTimeout(120_000);
    await signIn(page, ownerEmail);
    await page.setViewportSize({ width, height: 900 });

    for (const route of responsiveRoutes) {
      await page.goto(route);
      await expect(page.getByRole("main")).toBeVisible();
      const layout = await page.evaluate(() => {
        const main = document.querySelector("main");
        if (!main) throw new Error("Management page has no main content.");
        return { contentWidth: main.scrollWidth, viewportWidth: main.clientWidth };
      });
      expect(
        layout.contentWidth > layout.viewportWidth,
        `${route} overflows at ${width}px`,
      ).toBe(false);
    }
  });
}

function toPaise(displayAmount: string): number {
  return Math.round(Number(displayAmount.replace(/[^\d.]/g, "")) * 100);
}
