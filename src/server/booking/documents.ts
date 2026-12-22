import { eq } from "drizzle-orm";
import type { DB } from "@/db";
import { users } from "@/db/schema";
import { getSettings } from "@/lib/settings";
import { formatDate, minutesToTime } from "@/lib/dates";
import { renderPdf, type PdfLine } from "@/lib/pdf";
import { SIZE_LABEL } from "@/server/catalog";
import { ledger, paymentRows, type PaymentRow } from "./money";
import type { BookingRow } from "./service";

/** FR-C10b / TC-040 s5: invoice and receipt PDFs for a booking. */

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;
const KIND: Record<string, string> = { deposit: "Deposit", balance: "Balance", refund: "Refund", fee: "Cancellation fee kept" };
const METHOD: Record<string, string> = { card: "card", cash: "cash", in_person_card: "card in person" };

async function header(db: DB, b: BookingRow, title: string): Promise<PdfLine[]> {
  const s = await getSettings(db, ["businessName", "address", "phone"]);
  let who = { name: b.guestName ?? "", email: b.guestEmail ?? "" };
  if (b.customerId) {
    const [u] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, b.customerId));
    if (u) who = { name: u.name ?? "", email: u.email };
  }
  const out: PdfLine[] = [{ kind: "text", text: s.businessName, size: 18, bold: true }];
  if (s.address) out.push({ kind: "text", text: s.address, size: 10 });
  if (s.phone) out.push({ kind: "text", text: s.phone, size: 10 });
  out.push(
    { kind: "space", gap: 10 },
    { kind: "text", text: `${title} ${b.ref}`, size: 14, bold: true },
    { kind: "text", text: `Booking: ${b.serviceName}, ${formatDate(b.date)} at ${minutesToTime(b.startMin)}`, size: 10 },
    { kind: "text", text: `Vehicle: ${b.vehicleLabel} (${SIZE_LABEL[b.size]})`, size: 10 },
    { kind: "text", text: `Customer: ${[who.name, who.email].filter(Boolean).join(", ")}`, size: 10 },
    { kind: "rule" },
  );
  return out;
}

function totals(b: BookingRow, rows: PaymentRow[]): PdfLine[] {
  const l = ledger(b, rows);
  const deposit = rows.filter((r) => r.kind === "deposit").reduce((a, r) => a + r.amountCents, 0);
  const balance = rows.filter((r) => r.kind === "balance").reduce((a, r) => a + r.amountCents, 0);
  const out: PdfLine[] = [
    { kind: "text", text: "Total", right: usd(b.totalCents), bold: true },
    { kind: "text", text: "Deposit paid", right: usd(deposit) },
    { kind: "text", text: "Balance paid", right: usd(balance) },
  ];
  if (l.refunded) out.push({ kind: "text", text: "Refunded", right: `-${usd(l.refunded)}` });
  if (l.fees) out.push({ kind: "text", text: "Cancellation fee kept", right: usd(l.fees) });
  out.push({ kind: "text", text: "Balance due", right: usd(l.due), bold: true }, { kind: "text", text: `Status: ${l.due === 0 ? "PAID" : "OUTSTANDING"}`, bold: true, gap: 22 });
  return out;
}

export async function invoicePdf(db: DB, b: BookingRow): Promise<Uint8Array> {
  const rows = await paymentRows(db, b.id);
  const p = b.price;
  const lines: PdfLine[] = [
    ...(await header(db, b, "Invoice")),
    ...p.lines.map((x): PdfLine => ({ kind: "text", text: x.label, right: usd(x.cents) })),
    { kind: "rule" },
    { kind: "text", text: "Subtotal", right: usd(p.subtotalCents) },
    { kind: "text", text: `Tax (${p.taxRateBps / 100}%)`, right: usd(p.taxCents) },
    ...totals(b, rows),
  ];
  return renderPdf(`Invoice ${b.ref}`, lines);
}

export async function receiptPdf(db: DB, b: BookingRow): Promise<Uint8Array> {
  const rows = await paymentRows(db, b.id);
  const { timeZone } = await getSettings(db, ["timeZone"]);
  const fmt = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone });
  const payLines: PdfLine[] = rows.length
    ? rows.map((r): PdfLine => ({
        kind: "text",
        text: `${fmt.format(r.createdAt)}  ${KIND[r.kind] ?? r.kind} (${METHOD[r.method] ?? r.method}${r.cardLast4 ? ` ending ${r.cardLast4}` : ""})`,
        right: r.kind === "refund" ? `-${usd(r.amountCents)}` : usd(r.amountCents),
        size: 10,
      }))
    : [{ kind: "text", text: "No payments yet.", size: 10 }];
  const lines: PdfLine[] = [...(await header(db, b, "Receipt")), { kind: "text", text: "Payments", bold: true }, ...payLines, { kind: "rule" }, ...totals(b, rows)];
  return renderPdf(`Receipt ${b.ref}`, lines);
}

export function pdfResponse(bytes: Uint8Array, filename: string): Response {
  return new Response(Buffer.from(bytes), {
    headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${filename}"`, "cache-control": "private, no-store" },
  });
}
