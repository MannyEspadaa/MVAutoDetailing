import type { Metadata } from "next";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { listEnquiries } from "@/server/enquiries";
import { getSettings } from "@/lib/settings";
import { formatMoment } from "@/lib/dates";
import { DeleteEnquiry, MarkEnquiry } from "./EnquiryControls";

export const metadata: Metadata = { title: "Enquiries" };

// UC-03 / D-14 (TC-008 s2): contact-form messages, newest first.
export default async function EnquiriesPage() {
  await requirePage("enquiries", "/admin/enquiries");
  const db = await getDb();
  const [list, { timeZone, businessEmail }] = await Promise.all([listEnquiries(db), getSettings(db, ["timeZone", "businessEmail"])]);
  const waiting = list.filter((e) => e.status === "new").length;
  return (
    <>
      <h1>Enquiries</h1>
      <p className="muted">
        {waiting ? `${waiting} waiting for a reply. ` : "Nothing waiting. "}
        Each one is also emailed to {businessEmail || "every admin (set a business email in Business settings)"}.
      </p>
      {list.length === 0 ? (
        <p className="muted">No enquiries yet.</p>
      ) : (
        <ul className="plain-list" data-testid="enquiries">
          {list.map((e) => (
            <li key={e.id} id={`e-${e.id}`} className="enquiry" data-status={e.status} data-enquiry={e.id}>
              <p>
                <strong>{e.name}</strong> · <a className="link" href={`mailto:${e.email}`}>{e.email}</a>
                {e.phone && <> · {e.phone}</>} · <span className="muted">{formatMoment(e.createdAt, timeZone)}</span>
                {e.status === "handled" && <span className="pill"> Handled</span>}
              </p>
              <blockquote>{e.message}</blockquote>
              <div className="row-actions">
                <MarkEnquiry id={e.id} handled={e.status === "handled"} />
                <DeleteEnquiry id={e.id} name={e.name} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
