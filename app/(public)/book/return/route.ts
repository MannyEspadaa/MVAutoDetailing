import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db";
import { bookingOwner } from "@/server/web";
import { completeCheckout } from "@/server/booking/service";
import { appUrl } from "@/lib/notify/outbox";

export const dynamic = "force-dynamic";

// The payment provider sends the customer back here (UC-07 step 7 → 8, alternates 6a and 7a).
export async function GET(req: NextRequest) {
  const hold = req.nextUrl.searchParams.get("hold") ?? "";
  const owner = await bookingOwner(false);
  if (!owner || !/^[0-9a-f-]{36}$/i.test(hold)) return NextResponse.redirect(appUrl("/book"), 303);
  const r = await completeCheckout(await getDb(), owner, hold);
  switch (r.kind) {
    case "booked":
      return NextResponse.redirect(appUrl(`/book/confirmed/${r.bookingId}`), 303);
    case "unpaid":
      return NextResponse.redirect(appUrl(`/book/review/${r.holdId}?unpaid=1`), 303);
    case "expired":
      return NextResponse.redirect(appUrl("/book?expired=1"), 303);
    default:
      return NextResponse.redirect(appUrl("/book"), 303);
  }
}
