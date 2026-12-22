import type { Metadata } from "next";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { KIND_LABEL, listNotifications } from "@/server/messages";
import { getSettings } from "@/lib/settings";
import { formatMoment } from "@/lib/dates";

export const metadata: Metadata = { title: "Notifications" };

// FR-C15 / TC-045: every message we've sent this account, including those not emailed because
// email notifications are off (PT-03b).
export default async function NotificationsPage() {
  const user = await requirePage("customerDashboard", "/account/notifications");
  const db = await getDb();
  const [rows, { timeZone }] = await Promise.all([listNotifications(db, user.id), getSettings(db, ["timeZone"])]);
  return (
    <>
      <h1>Notifications</h1>
      {rows.length === 0 ? (
        <p className="muted">Nothing yet. Booking confirmations, reminders and updates will appear here.</p>
      ) : (
        <ol className="notifications" data-testid="notifications">
          {rows.map((n) => (
            <li key={n.id} data-kind={n.kind}>
              <details>
                <summary>
                  <span className="notif-kind">{KIND_LABEL[n.kind] ?? "Message"}</span>
                  <span className="notif-subject">{n.subject}</span>
                  <time className="muted" dateTime={n.createdAt.toISOString()}>
                    {formatMoment(n.createdAt, timeZone)}
                  </time>
                </summary>
                <p className="notif-body">{n.body}</p>
                {n.status === "not_emailed" && <p className="hint muted">Not emailed: email notifications are off in your profile.</p>}
                {n.status === "email_failed" && <p className="hint muted">The email for this couldn&apos;t be delivered. It is shown here instead.</p>}
              </details>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
