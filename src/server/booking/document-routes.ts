import { getDb } from "@/db";
import { requireRoute } from "@/server/web";
import { getBooking, getCustomerBooking } from "./service";
import { invoicePdf, pdfResponse, receiptPdf } from "./documents";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET handlers for the PDF routes (FR-C10b, TC-040). A customer gets only their own booking's
 * documents (another customer's reads as missing); the admin copy needs manageBookings.
 */
export function documentRoute(kind: "invoice" | "receipt", who: "customer" | "admin") {
  return async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
    const user = await requireRoute(who === "customer" ? "customerDashboard" : "manageBookings");
    if (user instanceof Response) return user;
    const { id } = await params;
    if (!UUID.test(id)) return new Response("Not found", { status: 404 });
    const db = await getDb();
    const b = who === "customer" ? await getCustomerBooking(db, user.id, id) : await getBooking(db, id);
    if (!b) return new Response("Not found", { status: 404 });
    const bytes = kind === "invoice" ? await invoicePdf(db, b) : await receiptPdf(db, b);
    return pdfResponse(bytes, `${kind}-${b.ref}.pdf`);
  };
}
