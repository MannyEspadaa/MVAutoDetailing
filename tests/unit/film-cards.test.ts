import { describe, it, expect } from "vitest";
import { getDb } from "@/db";
import { DEFAULT_FILM_CHAPTERS, FILM_CHAPTERS, resolveFilmCards } from "@/lib/film";
import { getSetting } from "@/lib/settings";
import { saveFilmChapters } from "@/server/site";

const EXT = "11111111-1111-4111-8111-111111111111";
const FULL = "22222222-2222-4222-8222-222222222222";
const services = [
  { id: EXT, name: "Exterior" },
  { id: FULL, name: "Full detail" },
];

describe("Film chapter cards", () => {
  it("one card per chapter; a card books the service named like it, or opens the plain booking form", () => {
    const cards = resolveFilmCards(DEFAULT_FILM_CHAPTERS, services);
    expect(cards).toHaveLength(FILM_CHAPTERS.length);
    expect(cards[0]).toEqual({ title: "Exterior", text: DEFAULT_FILM_CHAPTERS[0].text, href: `/book?service=${EXT}`, cta: "Book Exterior" });
    expect(cards[1]).toMatchObject({ title: "Paint", href: "/book", cta: "Book a detail" });
  });

  it("a chosen service wins over the name match; 'none' and a removed service open the plain form", () => {
    const content = DEFAULT_FILM_CHAPTERS.map((c) => ({ ...c }));
    content[1].serviceId = FULL;
    content[0].serviceId = "none";
    content[2].serviceId = "33333333-3333-4333-8333-333333333333"; // no longer bookable
    const cards = resolveFilmCards(content, services);
    expect([cards[0].href, cards[1].href, cards[1].cta, cards[2].href]).toEqual(["/book", `/book?service=${FULL}`, "Book Full detail", "/book"]);
  });

  it("the owner's text is saved and validated (title required, limits, known services only)", async () => {
    const db = await getDb();
    expect(await getSetting(db, "filmChapters")).toEqual(DEFAULT_FILM_CHAPTERS);
    const input = DEFAULT_FILM_CHAPTERS.map((c) => ({ ...c }));
    input[0] = { title: "  ", text: "x".repeat(201), serviceId: "44444444-4444-4444-8444-444444444444" };
    const bad = await saveFilmChapters(db, input, [EXT]);
    expect(bad).toEqual({
      ok: false,
      errors: { title0: "Exterior: enter a title.", text0: "Exterior: keep the description under 200 characters.", service0: "Exterior: choose a service from the list." },
    });
    expect(await getSetting(db, "filmChapters")).toEqual(DEFAULT_FILM_CHAPTERS);
    input[0] = { title: " Paint correction ", text: " Two-stage machine polish. ", serviceId: EXT };
    expect(await saveFilmChapters(db, input, [EXT])).toEqual({ ok: true });
    expect((await getSetting(db, "filmChapters"))[0]).toEqual({ title: "Paint correction", text: "Two-stage machine polish.", serviceId: EXT });
  });
});
