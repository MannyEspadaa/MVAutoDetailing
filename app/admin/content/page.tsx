import type { Metadata } from "next";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { getSettings } from "@/lib/settings";
import { removeFaqAction } from "@app/actions/admin-site";
import Link from "next/link";
import { FaqForm, FilmChaptersForm, HeroForm, PoliciesForm } from "./forms";
import { services as servicesTable } from "@/db/schema";
import { asc } from "drizzle-orm";

export const metadata: Metadata = { title: "Site content" };

// UC-20 / FR-A12: hero, FAQ and policies (hours are on the Availability page), edited without code (NFR-14, TC-068).
export default async function ContentPage() {
  await requirePage("manageContent", "/admin/content");
  const db = await getDb();
  const s = await getSettings(db, ["heroHeadline", "heroPromise", "heroImageMediaId", "heroImageAlt", "faq", "policies", "filmChapters"]);
  const services = await db.select({ id: servicesTable.id, name: servicesTable.name, active: servicesTable.active }).from(servicesTable).orderBy(asc(servicesTable.sort), asc(servicesTable.name));
  return (
    <>
      <h1>Site content</h1>
      <p className="muted">Changes show on the website as soon as they're saved.</p>
      <section className="admin-section" aria-labelledby="hero-h">
        <h2 id="hero-h">Homepage opening screen</h2>
        <p className="muted">Shown over the opening screen of the homepage film, with the Book now button.</p>
        <HeroForm v={s} />
      </section>
      <section className="admin-section" aria-labelledby="film-chapters-h">
        <h2 id="film-chapters-h">Film chapters</h2>
        <p className="muted">As visitors scroll through the homepage film, a card with this text appears at each chapter. Pressing it opens the booking form with that service already chosen.</p>
        <FilmChaptersForm v={s.filmChapters} services={services} />
      </section>
      <section className="admin-section" aria-labelledby="faq-h">
        <h2 id="faq-h">FAQ</h2>
        {s.faq.length === 0 ? (
          <p className="muted">No questions yet.</p>
        ) : (
          <ul style={{ paddingLeft: 18 }}>
            {s.faq.map((f) => (
              <li key={f.id} style={{ marginBottom: 12 }}>
                <strong>{f.q}</strong>
                <div className="muted">{f.a}</div>
                <form action={removeFaqAction}>
                  <input type="hidden" name="id" value={f.id} />
                  <button type="submit" className="btn btn-ghost btn-small" aria-label={`Remove question: ${f.q}`}>
                    Remove
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
        <h3>Add a question</h3>
        <FaqForm />
      </section>
      <section className="admin-section" aria-labelledby="pol-h">
        <h2 id="pol-h">Policies</h2>
        <PoliciesForm v={s.policies} />
      </section>
      <section className="admin-section" aria-labelledby="hours-h">
        <h2 id="hours-h">Opening hours</h2>
        <p>
          Opening hours are set under <Link href="/admin/availability">Availability</Link>, because the same hours decide which times customers can book.
        </p>
      </section>
    </>
  );
}
