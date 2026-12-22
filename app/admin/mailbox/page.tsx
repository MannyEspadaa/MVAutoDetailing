import type { Metadata } from "next";
import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { outbox } from "@/db/schema";
import { requirePage } from "@/server/web";
import { notFound } from "next/navigation";
import { devMailboxEnabled } from "@/lib/notify/outbox";

export const metadata: Metadata = { title: "Mailbox" };

// Development mailbox: every email the system sent, newest first (test environment "readable mailbox").
export default async function MailboxPage() {
  if (!devMailboxEnabled()) notFound();
  await requirePage("devMailbox", "/admin/mailbox");
  const rows = await (await getDb()).select().from(outbox).orderBy(desc(outbox.createdAt)).limit(100);
  return (
    <>
      <h1>Mailbox</h1>
      <p className="muted">Outgoing messages recorded by the development mail transport.</p>
      <table className="data">
        <thead>
          <tr>
            <th scope="col">Sent</th>
            <th scope="col">To</th>
            <th scope="col">Subject</th>
            <th scope="col">Body</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{r.createdAt.toISOString()}</td>
              <td>{r.toAddress}</td>
              <td>{r.subject}</td>
              <td>
                <pre className="mail">{r.body}</pre>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
