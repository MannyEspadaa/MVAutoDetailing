"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { protectedAction } from "@/server/protected-action";
import { addClosedDate, removeClosedDate, saveAvailability, saveHours } from "@/server/site";
import { WEEKDAYS } from "@/lib/settings";
import { checked, str, type FormState } from "@/lib/form";

const FIX = "Fix the highlighted fields.";

function done(message: string): FormState {
  revalidatePath("/", "layout");
  return { ok: true, message, at: Date.now() };
}

// UC-15 / FR-A4.
export const saveAvailabilityAction = protectedAction("availability", async (_u, _p: FormState, fd: FormData): Promise<FormState> => {
  const r = await saveAvailability(await getDb(), {
    slotsPerHour: str(fd, "slotsPerHour"),
    bufferMin: str(fd, "bufferMin"),
    horizonDays: str(fd, "horizonDays"),
    timeZone: str(fd, "timeZone"),
  });
  return r.ok ? done("Booking rules saved.") : { errors: r.errors, error: FIX };
});

// Business hours: one setting drives the website (FR-H8, FR-A12) and offered times (FR-A4) (A-17).
export const saveHoursAction = protectedAction("availability", async (_u, _p: FormState, fd: FormData): Promise<FormState> => {
  const input = Object.fromEntries(
    WEEKDAYS.map((d) => [d, { closed: checked(fd, `${d}_closed`), open: str(fd, `${d}_open`), close: str(fd, `${d}_close`) }]),
  );
  const r = await saveHours(await getDb(), input);
  return r.ok ? done("Hours saved.") : { errors: r.errors, error: Object.values(r.errors).join(" ") };
});

export const addClosedDateAction = protectedAction("availability", async (_u, _p: FormState, fd: FormData): Promise<FormState> => {
  const r = await addClosedDate(await getDb(), str(fd, "date"), str(fd, "note"));
  return r.ok ? done("Closed date added.") : { errors: r.errors, error: FIX };
});

export const removeClosedDateAction = protectedAction("availability", async (_u, fd: FormData): Promise<void> => {
  await removeClosedDate(await getDb(), str(fd, "date").slice(0, 10));
  revalidatePath("/", "layout");
});
