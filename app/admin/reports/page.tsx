import type { Metadata } from "next";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { buildReport, CSV_REPORTS, parseRange, rate, type CsvReport, type Period } from "@/server/reports";
import { formatDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";

export const metadata: Metadata = { title: "Reports" };

// UC-19 / FR-A10 (TC-067, PT-07). Admins, and staff granted reports (D-09). Read-only.
export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  await requirePage("reports", "/admin/reports");
  const db = await getDb();
  const q = await searchParams;
  const parsed = await parseRange(db, q.from, q.to);
  const r = await buildReport(db, parsed.range);
  const csv = (kind: CsvReport) => `/admin/reports/export?report=${kind}&from=${r.range.from}&to=${r.range.to}`;
  const Download = ({ kind }: { kind: CsvReport }) => (
    <a className="link" href={csv(kind)} download data-testid={`csv-${kind}`}>
      Download CSV
    </a>
  );
  const PeriodTable = ({ list, kind, head, testId }: { list: Period[]; kind: CsvReport; head: string; testId: string }) => (
    <section className="admin-section" aria-labelledby={`${testId}-h`}>
      <h2 id={`${testId}-h`}>
        {CSV_REPORTS[kind]} <Download kind={kind} />
      </h2>
      <div className="table-scroll">
        <table className="data" data-testid={testId}>
          <thead>
            <tr>
              <th scope="col">{head}</th>
              <th scope="col">Completed bookings</th>
              <th scope="col">Revenue</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.key} data-key={p.key}>
                <td>{p.label}</td>
                <td>{p.bookings}</td>
                <td>{formatMoney(p.revenueCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
  return (
    <>
      <h1>Reports</h1>
      <form method="get" className="report-range" data-testid="report-range">
        <div className="field">
          <label htmlFor="r-from">From</label>
          <input id="r-from" type="date" name="from" defaultValue={r.range.from} required />
        </div>
        <div className="field">
          <label htmlFor="r-to">To</label>
          <input id="r-to" type="date" name="to" defaultValue={r.range.to} required />
        </div>
        <button type="submit" className="btn btn-primary">
          Show reports
        </button>
      </form>
      {!parsed.ok && (
        <p className="form-error" role="alert">
          {parsed.error} Showing this week instead.
        </p>
      )}
      <p className="muted">
        {formatDate(r.range.from)} to {formatDate(r.range.to)}, by appointment date. Revenue is the price of completed work before tax.
      </p>

      <section className="admin-section" aria-labelledby="sum-h">
        <h2 id="sum-h">
          Summary <Download kind="summary" />
        </h2>
        <dl className="report-summary" data-testid="report-summary">
          <div data-figure="revenue">
            <dt>Revenue</dt>
            <dd>{formatMoney(r.revenueCents)}</dd>
          </div>
          <div data-figure="completed">
            <dt>Completed bookings</dt>
            <dd>{r.completed}</dd>
          </div>
          <div data-figure="cancellation">
            <dt>Cancellation rate</dt>
            <dd>{rate(r.cancelled, r.total)}</dd>
          </div>
          <div data-figure="repeat">
            <dt>Repeat-customer rate</dt>
            <dd>{rate(r.repeatCustomers, r.customers)}</dd>
          </div>
          <div data-figure="tax">
            <dt>Tax collected</dt>
            <dd>{formatMoney(r.taxCents)}</dd>
          </div>
          <div data-figure="fees">
            <dt>Cancellation fees kept</dt>
            <dd>{formatMoney(r.feesCents)}</dd>
          </div>
        </dl>
      </section>

      <section className="admin-section" aria-labelledby="svc-h">
        <h2 id="svc-h">
          Revenue by service <Download kind="by-service" />
        </h2>
        {r.byService.length === 0 ? (
          <p className="muted" data-testid="by-service">No completed work in this range.</p>
        ) : (
          <table className="data" data-testid="by-service">
            <thead>
              <tr>
                <th scope="col">Service</th>
                <th scope="col">Completed bookings</th>
                <th scope="col">Revenue</th>
              </tr>
            </thead>
            <tbody>
              {r.byService.map((s) => (
                <tr key={s.service}>
                  <td>{s.service}</td>
                  <td>{s.bookings}</td>
                  <td>{formatMoney(s.revenueCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="admin-section" aria-labelledby="staff-h">
        <h2 id="staff-h">
          Bookings by staff <Download kind="by-staff" />
        </h2>
        {r.byStaff.length === 0 ? (
          <p className="muted" data-testid="by-staff">No bookings in this range.</p>
        ) : (
          <table className="data" data-testid="by-staff">
            <thead>
              <tr>
                <th scope="col">Staff member</th>
                <th scope="col">Bookings (not cancelled)</th>
              </tr>
            </thead>
            <tbody>
              {r.byStaff.map((s) => (
                <tr key={s.staffId ?? "none"}>
                  <td>{s.staff}</td>
                  <td>{s.bookings}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <PeriodTable list={r.byWeek} kind="by-week" head="Week" testId="by-week" />
      <PeriodTable list={r.byMonth} kind="by-month" head="Month" testId="by-month" />
      <PeriodTable list={r.byDay} kind="by-day" head="Day" testId="by-day" />
    </>
  );
}
