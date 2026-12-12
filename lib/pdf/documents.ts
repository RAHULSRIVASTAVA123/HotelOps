import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

import { formatIsoDate, type IsoDate } from "@/lib/domain/dates";
import { formatPaiseAscii } from "@/lib/domain/money";

/**
 * Invoice and receipt PDFs.
 *
 * Built with the standard PDF fonts so there is nothing to install and nothing
 * to download at runtime. Amounts are written as "INR 9,000.00" because the
 * rupee sign is outside the WinAnsi encoding those fonts use.
 */

const PAGE = { width: 595.28, height: 841.89 } as const; // A4 in points
const MARGIN = 48;
const INK = rgb(0.06, 0.09, 0.15);
const MUTED = rgb(0.36, 0.41, 0.47);
const LINE = rgb(0.85, 0.88, 0.92);
const BRAND = rgb(0.18, 0.36, 0.84);

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
}

function drawText(
  page: PDFPage,
  text: string,
  options: { x: number; y: number; size?: number; font: PDFFont; color?: ReturnType<typeof rgb> },
) {
  page.drawText(text, {
    x: options.x,
    y: options.y,
    size: options.size ?? 10,
    font: options.font,
    color: options.color ?? INK,
  });
}

function drawRight(
  page: PDFPage,
  text: string,
  options: { right: number; y: number; size?: number; font: PDFFont; color?: ReturnType<typeof rgb> },
) {
  const size = options.size ?? 10;
  const width = options.font.widthOfTextAtSize(text, size);
  drawText(page, text, { ...options, x: options.right - width, y: options.y, size });
}

function drawRule(page: PDFPage, y: number) {
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: PAGE.width - MARGIN, y },
    thickness: 0.7,
    color: LINE,
  });
}

function header(
  page: PDFPage,
  fonts: Fonts,
  params: {
    organisation: string;
    property: string;
    address: string[];
    title: string;
    reference: string;
    isDemo?: boolean;
  },
) {
  let y = PAGE.height - MARGIN;

  drawText(page, params.organisation, { x: MARGIN, y, size: 16, font: fonts.bold });
  drawRight(page, params.title, { right: PAGE.width - MARGIN, y, size: 16, font: fonts.bold, color: BRAND });

  y -= 16;
  drawText(page, params.property, { x: MARGIN, y, size: 10, font: fonts.regular, color: MUTED });
  drawRight(page, params.reference, {
    right: PAGE.width - MARGIN,
    y,
    size: 10,
    font: fonts.regular,
    color: MUTED,
  });

  for (const line of params.address) {
    y -= 12;
    drawText(page, line, { x: MARGIN, y, size: 9, font: fonts.regular, color: MUTED });
  }

  if (params.isDemo) {
    y -= 14;
    drawText(page, "SAMPLE DATA - demo organisation, not a real property", {
      x: MARGIN,
      y,
      size: 8,
      font: fonts.bold,
      color: rgb(0.7, 0.45, 0.05),
    });
  }

  y -= 14;
  drawRule(page, y);
  return y - 22;
}

function footer(page: PDFPage, fonts: Fonts, note: string) {
  drawRule(page, MARGIN + 28);
  drawText(page, note, {
    x: MARGIN,
    y: MARGIN + 14,
    size: 8,
    font: fonts.regular,
    color: MUTED,
  });
}

export interface InvoicePdfInput {
  organisation: string;
  property: string;
  propertyAddress: (string | null)[];
  isDemo?: boolean;
  invoice: {
    number: string;
    issueDate: IsoDate;
    dueDate: IsoDate;
    periodStart: IsoDate | null;
    periodEnd: IsoDate | null;
    status: string;
    subtotalPaise: number;
    discountPaise: number;
    lateFeePaise: number;
    totalPaise: number;
    paidPaise: number;
    notes: string | null;
  };
  resident: { name: string; code: string; phone: string; room: string | null };
  lines: { description: string; amountPaise: number }[];
  payments: { receiptNumber: string | null; amountPaise: number; receivedOn: string }[];
}

export async function renderInvoicePdf(input: InvoicePdfInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Invoice ${input.invoice.number}`);
  pdf.setProducer("HostelOps");
  pdf.setCreator("HostelOps");

  const page = pdf.addPage([PAGE.width, PAGE.height]);
  const fonts: Fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
  };

  let y = header(page, fonts, {
    organisation: input.organisation,
    property: input.property,
    address: input.propertyAddress.filter((line): line is string => Boolean(line)),
    title: "INVOICE",
    reference: input.invoice.number,
    isDemo: input.isDemo,
  });

  drawText(page, "Billed to", { x: MARGIN, y, size: 8, font: fonts.bold, color: MUTED });
  drawRight(page, "Details", { right: PAGE.width - MARGIN, y, size: 8, font: fonts.bold, color: MUTED });
  y -= 14;

  drawText(page, input.resident.name, { x: MARGIN, y, size: 11, font: fonts.bold });
  drawRight(page, `Issued ${formatIsoDate(input.invoice.issueDate)}`, {
    right: PAGE.width - MARGIN,
    y,
    font: fonts.regular,
  });
  y -= 13;

  drawText(page, `${input.resident.code} · ${input.resident.phone}`, {
    x: MARGIN,
    y,
    size: 9,
    font: fonts.regular,
    color: MUTED,
  });
  drawRight(page, `Due ${formatIsoDate(input.invoice.dueDate)}`, {
    right: PAGE.width - MARGIN,
    y,
    font: fonts.regular,
  });
  y -= 13;

  if (input.resident.room) {
    drawText(page, `Room ${input.resident.room}`, {
      x: MARGIN,
      y,
      size: 9,
      font: fonts.regular,
      color: MUTED,
    });
  }
  if (input.invoice.periodStart && input.invoice.periodEnd) {
    drawRight(
      page,
      `Period ${formatIsoDate(input.invoice.periodStart)} - ${formatIsoDate(input.invoice.periodEnd)}`,
      { right: PAGE.width - MARGIN, y, size: 9, font: fonts.regular, color: MUTED },
    );
  }

  y -= 26;
  drawRule(page, y + 10);
  drawText(page, "Description", { x: MARGIN, y, size: 8, font: fonts.bold, color: MUTED });
  drawRight(page, "Amount", { right: PAGE.width - MARGIN, y, size: 8, font: fonts.bold, color: MUTED });
  y -= 6;
  drawRule(page, y);
  y -= 16;

  for (const line of input.lines) {
    drawText(page, line.description.slice(0, 78), { x: MARGIN, y, font: fonts.regular });
    drawRight(page, formatPaiseAscii(line.amountPaise), {
      right: PAGE.width - MARGIN,
      y,
      font: fonts.regular,
    });
    y -= 16;
    if (y < 220) break;
  }

  y -= 6;
  drawRule(page, y);
  y -= 18;

  const totals: [string, number, boolean?][] = [
    ["Subtotal", input.invoice.subtotalPaise],
    ...(input.invoice.discountPaise > 0
      ? ([["Discount", -input.invoice.discountPaise]] as [string, number][])
      : []),
    ...(input.invoice.lateFeePaise > 0
      ? ([["Late fee", input.invoice.lateFeePaise]] as [string, number][])
      : []),
    ["Total", input.invoice.totalPaise, true],
    ["Paid", input.invoice.paidPaise],
    ["Outstanding", input.invoice.totalPaise - input.invoice.paidPaise, true],
  ];

  for (const [label, amount, strong] of totals) {
    const font = strong ? fonts.bold : fonts.regular;
    drawRight(page, label, { right: PAGE.width - MARGIN - 110, y, font, color: strong ? INK : MUTED });
    drawRight(page, formatPaiseAscii(amount), { right: PAGE.width - MARGIN, y, font });
    y -= 15;
  }

  if (input.payments.length > 0) {
    y -= 10;
    drawText(page, "Payments received", { x: MARGIN, y, size: 8, font: fonts.bold, color: MUTED });
    y -= 14;
    for (const payment of input.payments.slice(0, 6)) {
      drawText(
        page,
        `${payment.receiptNumber ?? "Receipt pending"} · ${payment.receivedOn}`,
        { x: MARGIN, y, size: 9, font: fonts.regular, color: MUTED },
      );
      drawRight(page, formatPaiseAscii(payment.amountPaise), {
        right: PAGE.width - MARGIN,
        y,
        size: 9,
        font: fonts.regular,
      });
      y -= 13;
    }
  }

  if (input.invoice.notes) {
    y -= 10;
    drawText(page, input.invoice.notes.slice(0, 110), {
      x: MARGIN,
      y,
      size: 9,
      font: fonts.regular,
      color: MUTED,
    });
  }

  footer(
    page,
    fonts,
    `Invoice ${input.invoice.number} · status ${input.invoice.status} · generated ${formatIsoDate(
      new Date().toISOString().slice(0, 10) as IsoDate,
    )}. A security deposit is refundable and is not income.`,
  );

  return pdf.save();
}

export interface ReceiptPdfInput {
  organisation: string;
  property: string;
  propertyAddress: (string | null)[];
  isDemo?: boolean;
  receipt: {
    number: string;
    receivedOn: string;
    method: string;
    reference: string | null;
    amountPaise: number;
    isDeposit: boolean;
    status: string;
  };
  resident: { name: string; code: string; phone: string };
  allocations: { invoiceNumber: string; amountPaise: number }[];
  balanceAfterPaise: number;
}

export async function renderReceiptPdf(input: ReceiptPdfInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Receipt ${input.receipt.number}`);
  pdf.setProducer("HostelOps");
  pdf.setCreator("HostelOps");

  const page = pdf.addPage([PAGE.width, PAGE.height]);
  const fonts: Fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
  };

  let y = header(page, fonts, {
    organisation: input.organisation,
    property: input.property,
    address: input.propertyAddress.filter((line): line is string => Boolean(line)),
    title: "RECEIPT",
    reference: input.receipt.number,
    isDemo: input.isDemo,
  });

  drawText(page, "Received from", { x: MARGIN, y, size: 8, font: fonts.bold, color: MUTED });
  y -= 14;
  drawText(page, `${input.resident.name} (${input.resident.code})`, {
    x: MARGIN,
    y,
    size: 11,
    font: fonts.bold,
  });
  drawRight(page, input.receipt.receivedOn, { right: PAGE.width - MARGIN, y, font: fonts.regular });
  y -= 14;
  drawText(page, input.resident.phone, { x: MARGIN, y, size: 9, font: fonts.regular, color: MUTED });
  drawRight(page, `Method: ${input.receipt.method}`, {
    right: PAGE.width - MARGIN,
    y,
    size: 9,
    font: fonts.regular,
    color: MUTED,
  });

  y -= 32;
  page.drawRectangle({
    x: MARGIN,
    y: y - 12,
    width: PAGE.width - MARGIN * 2,
    height: 46,
    color: rgb(0.95, 0.97, 1),
  });
  drawText(page, "Amount received", { x: MARGIN + 14, y: y + 18, size: 9, font: fonts.regular, color: MUTED });
  drawText(page, formatPaiseAscii(input.receipt.amountPaise), {
    x: MARGIN + 14,
    y: y - 2,
    size: 18,
    font: fonts.bold,
  });
  if (input.receipt.isDeposit) {
    drawRight(page, "Refundable security deposit", {
      right: PAGE.width - MARGIN - 14,
      y: y + 8,
      size: 9,
      font: fonts.bold,
      color: MUTED,
    });
  }

  y -= 48;

  if (input.receipt.reference) {
    drawText(page, `Reference: ${input.receipt.reference}`, {
      x: MARGIN,
      y,
      size: 9,
      font: fonts.regular,
      color: MUTED,
    });
    y -= 20;
  }

  if (input.allocations.length > 0) {
    drawText(page, "Applied to", { x: MARGIN, y, size: 8, font: fonts.bold, color: MUTED });
    y -= 6;
    drawRule(page, y);
    y -= 16;
    for (const allocation of input.allocations) {
      drawText(page, `Invoice ${allocation.invoiceNumber}`, { x: MARGIN, y, font: fonts.regular });
      drawRight(page, formatPaiseAscii(allocation.amountPaise), {
        right: PAGE.width - MARGIN,
        y,
        font: fonts.regular,
      });
      y -= 15;
    }
  } else if (!input.receipt.isDeposit) {
    drawText(page, "Held as an advance against future invoices.", {
      x: MARGIN,
      y,
      size: 9,
      font: fonts.regular,
      color: MUTED,
    });
    y -= 15;
  }

  y -= 10;
  drawRule(page, y + 8);
  drawRight(page, "Balance after this receipt", {
    right: PAGE.width - MARGIN - 110,
    y: y - 8,
    font: fonts.bold,
  });
  drawRight(page, formatPaiseAscii(input.balanceAfterPaise), {
    right: PAGE.width - MARGIN,
    y: y - 8,
    font: fonts.bold,
  });

  footer(
    page,
    fonts,
    `Receipt ${input.receipt.number} · ${input.receipt.status} · this is a computer-generated receipt and needs no signature.`,
  );

  return pdf.save();
}
