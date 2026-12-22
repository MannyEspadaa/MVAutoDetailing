import { z } from "zod";

/**
 * The film's chapters (user-supplied "Detail Studio" film). The start times belong to the film
 * file, so they stay in code; the card text and the service each card books are site content
 * the owner edits under Site content → Film chapters (NFR-14).
 */
export const FILM_CHAPTERS = [
  { key: "exterior", name: "Exterior", at: 0 },
  { key: "paint", name: "Paint", at: 2.8 },
  { key: "lights", name: "Lights", at: 5.6 },
  { key: "wheels", name: "Wheels", at: 8.4 },
  { key: "cabin", name: "Cabin", at: 10.3 },
  { key: "leather", name: "Leather", at: 12.55 },
  { key: "carpet", name: "Carpet", at: 14.1 },
] as const;

/** "" = the service with the same name as the card, if there is one; "none" = the plain booking form. */
export const chapterService = z.union([z.literal(""), z.literal("none"), z.string().uuid()]);
export const filmChapter = z.object({
  title: z.string().trim().min(1).max(40),
  text: z.string().trim().max(200),
  serviceId: chapterService,
});
export const filmChaptersSchema = z.array(filmChapter).length(FILM_CHAPTERS.length);
export type FilmChapterContent = z.infer<typeof filmChapter>;

// Starting text describing what each part of the film shows. The owner replaces it with their
// own wording; no prices, times or claims are made here.
export const DEFAULT_FILM_CHAPTERS: FilmChapterContent[] = [
  { title: "Exterior", text: "Hand wash and dry for the whole body, from roof to sills.", serviceId: "" },
  { title: "Paint", text: "Paint cleaned of road film and protected to keep its gloss.", serviceId: "" },
  { title: "Lights", text: "Headlight and tail-light lenses cleaned so they shine clear.", serviceId: "" },
  { title: "Wheels", text: "Wheels, tires and wheel wells cleaned of brake dust and grime.", serviceId: "" },
  { title: "Cabin", text: "Inside vacuumed and wiped down, from the dash to the door pockets.", serviceId: "" },
  { title: "Leather", text: "Leather seats cleaned and conditioned.", serviceId: "" },
  { title: "Carpet", text: "Carpets and mats vacuumed and shampooed.", serviceId: "" },
];

export type FilmCard = { title: string; text: string; href: string; cta: string };

/**
 * What each chapter's card shows and where it leads: the booking form with the chosen service
 * already picked, or the plain booking form when no bookable service matches.
 */
export function resolveFilmCards(content: FilmChapterContent[], services: { id: string; name: string }[]): FilmCard[] {
  return FILM_CHAPTERS.map((ch, i) => {
    const c = content[i] ?? DEFAULT_FILM_CHAPTERS[i];
    const svc =
      c.serviceId === "none"
        ? undefined
        : c.serviceId
          ? services.find((s) => s.id === c.serviceId)
          : services.find((s) => s.name.trim().toLowerCase() === c.title.trim().toLowerCase());
    return svc
      ? { title: c.title, text: c.text, href: `/book?service=${svc.id}`, cta: `Book ${svc.name}` }
      : { title: c.title, text: c.text, href: "/book", cta: "Book a detail" };
  });
}
