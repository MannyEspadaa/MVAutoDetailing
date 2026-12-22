import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { listCustomers } from "@/server/customers";

export const metadata: Metadata = { title: "Customers" };

// FR-A8: customer records.
export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requirePage("customerRecords", "/admin/customers");
  const { q = "" } = await searchParams;
  const rows = await listCustomers(await getDb(), q);
  return (
    <>
      <h1>Customers</h1>
      <form method="get" className="row-actions" role="search">
        <label htmlFor="c-q">Find a customer</label>
        <input id="c-q" name="q" defaultValue={q} placeholder="Name, email or phone" maxLength={80} />
        <button className="btn btn-ghost btn-small" type="submit">
          Search
        </button>
      </form>
      {rows.length === 0 ? (
        <p className="muted">{q ? "No customers match." : "No customers yet."}</p>
      ) : (
        <div className="table-scroll">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Email</th>
                <th scope="col">Phone</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link className="link" href={`/admin/customers/${c.id}`}>
                      {c.name || "(no name)"}
                    </Link>
                  </td>
                  <td>{c.email}</td>
                  <td>{c.phone ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
