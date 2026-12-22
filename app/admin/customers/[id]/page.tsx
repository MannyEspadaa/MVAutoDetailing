import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { customerRecord } from "@/server/customers";
import { STATUS_LABEL } from "@/server/booking/service";
import { SIZE_LABEL } from "@/server/catalog";
import { formatDate, minutesToTime } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { removeCustomerNoteAction } from "@app/actions/admin-bookings";
import { CustomerNoteForm } from "./NoteForm";

export const metadata: Metadata = { title: "Customer" };

// FR-A8 / TC-064.
export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requirePage("customerRecords", `/admin/customers/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const r = await customerRecord(await getDb(), id);
  if (!r) notFound();
  const u = r.user;
  return (
    <>
      <p>
        <Link className="link" href="/admin/customers">
          ← Customers
        </Link>
      </p>
      <h1>{u.name || u.email}</h1>
      {u.deletedAt && <p className="warn-text">This account was deleted.</p>}
      <section aria-labelledby="contact-h">
        <h2 id="contact-h">Contact</h2>
        <dl className="facts" data-testid="cust-contact">
          <dt>Email</dt>
          <dd>{u.email}</dd>
          <dt>Phone</dt>
          <dd>{u.phone || "Not given"}</dd>
          <dt>Address</dt>
          <dd>{u.defaultAddress || "Not given"}</dd>
          <dt>Total spend</dt>
          <dd data-testid="cust-spend">{formatMoney(r.totalSpendCents)}</dd>
        </dl>
      </section>
      <section aria-labelledby="veh-h">
        <h2 id="veh-h">Vehicles</h2>
        {r.vehicles.length === 0 ? (
          <p className="muted">No vehicles saved.</p>
        ) : (
          <ul data-testid="cust-vehicles">
            {r.vehicles.map((v) => (
              <li key={v.id}>
                {[v.year, v.make, v.model].filter(Boolean).join(" ")} · {SIZE_LABEL[v.size]}
                {v.color && ` · ${v.color}`}
                {v.hiddenAt && <span className="muted"> (removed by the customer)</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="hist-h">
        <h2 id="hist-h">Bookings</h2>
        {r.bookings.length === 0 ? (
          <p className="muted">No bookings yet.</p>
        ) : (
          <div className="table-scroll">
            <table className="data" data-testid="cust-bookings">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Service</th>
                  <th scope="col">Status</th>
                  <th scope="col">Total</th>
                  <th scope="col">Paid</th>
                </tr>
              </thead>
              <tbody>
                {r.bookings.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <Link className="link" href={`/admin/bookings/${b.id}`}>
                        {formatDate(b.date)}, {minutesToTime(b.startMin)}
                      </Link>
                    </td>
                    <td>{b.serviceName}</td>
                    <td>{STATUS_LABEL[b.status]}</td>
                    <td>{formatMoney(b.totalCents)}</td>
                    <td>{formatMoney(b.paidCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section aria-labelledby="cnotes-h">
        <h2 id="cnotes-h">Notes</h2>
        <CustomerNoteForm customerId={u.id} />
        {r.notes.length > 0 && (
          <ul className="note-list" data-testid="cust-notes">
            {r.notes.map((n) => (
              <li key={n.id}>
                <p>{n.body}</p>
                <p className="muted">
                  {n.author && `${n.author}, `}
                  {n.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC
                </p>
                <form action={removeCustomerNoteAction}>
                  <input type="hidden" name="noteId" value={n.id} />
                  <input type="hidden" name="customerId" value={u.id} />
                  <button className="btn btn-ghost btn-small" type="submit">
                    Remove note
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
