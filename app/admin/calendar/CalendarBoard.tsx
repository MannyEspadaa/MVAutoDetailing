"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { moveBookingAction } from "@app/actions/admin-bookings";
import type { CalendarItem } from "@/server/booking/admin";

const ROW_PX = 28; // one half hour
const STEP = 30;

function hhmm(m: number) {
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

type Day = { date: string; label: string; closed: boolean };
type Pending = { item: CalendarItem; date: string; startMin: number; label: string };

/**
 * Day and week views (FR-A2a) with drag-to-move (UC-14 step 4, TC-055/056). Dropping a booking
 * on a time asks whether to tell the customer; the server checks the move and gives the reason
 * when it refuses, and the booking then stays where it was.
 */
export function CalendarBoard({ days, items, first, last, today }: { days: Day[]; items: CalendarItem[]; first: number; last: number; today: string }) {
  const router = useRouter();
  const [pending, setPending] = useState<Pending | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const [over, setOver] = useState<string | null>(null);
  // Where on the card it was grabbed, so the card's top edge (its start) lands where it's dropped (review L-4).
  const grab = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const slots: number[] = [];
  for (let m = first; m < last; m += STEP) slots.push(m);

  useEffect(() => {
    if (pending) dialog.current?.showModal();
    else dialog.current?.close();
  }, [pending]);

  const slotAt = (e: React.DragEvent<HTMLElement>) => {
    const top = e.currentTarget.getBoundingClientRect().top;
    const i = Math.min(slots.length - 1, Math.max(0, Math.round((e.clientY - grab.current - top) / ROW_PX)));
    return first + i * STEP;
  };

  const lanes = (list: CalendarItem[]) => {
    const ends: number[] = [];
    return list.map((it) => {
      let lane = ends.findIndex((e) => e <= it.startMin);
      if (lane === -1) lane = ends.length;
      ends[lane] = it.startMin + it.durationMin;
      return { it, lane };
    });
  };

  const move = (notify: boolean) => {
    if (!pending) return;
    const fd = new FormData();
    fd.set("id", pending.item.id);
    fd.set("date", pending.date);
    fd.set("time", hhmm(pending.startMin));
    if (notify) fd.set("notify", "on");
    start(async () => {
      const r = await moveBookingAction({}, fd);
      setPending(null);
      setResult(r.ok ? { ok: true, text: r.message ?? "Booking moved." } : { ok: false, text: `Not moved: ${r.error ?? "that time can't be used."}` });
      router.refresh();
    });
  };

  return (
    <>
      <div aria-live="polite">
        {result && (
          <div className={result.ok ? "form-ok" : "form-error"} role={result.ok ? "status" : "alert"} data-testid="cal-result">
            {result.text}
          </div>
        )}
      </div>
      <div className="cal-scroll">
        <div className="cal-grid" data-testid="calendar" data-view={days.length === 1 ? "day" : "week"} style={{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(9rem, 1fr))` }}>
          <div className="cal-corner" />
          {days.map((d) => (
            <div key={d.date} className={`cal-dayhead${d.date === today ? " is-today" : ""}`}>
              {d.label.replace(/ \d{4}$/, "")}
              {d.closed && <span className="muted"> · closed</span>}
            </div>
          ))}
          <div className="cal-times" style={{ height: slots.length * ROW_PX }}>
            {slots.map((m) =>
              m % 60 === 0 ? (
                <span key={m} style={{ top: ((m - first) / STEP) * ROW_PX }}>
                  {hhmm(m)}
                </span>
              ) : null,
            )}
          </div>
          {days.map((d) => {
            const mine = items.filter((i) => i.date === d.date).sort((a, b) => a.startMin - b.startMin);
            const placed = lanes(mine);
            const width = Math.max(1, ...placed.map((p) => p.lane + 1));
            return (
              <div
                key={d.date}
                className={`cal-col${d.closed ? " is-closed" : ""}`}
                style={{ height: slots.length * ROW_PX }}
                data-date={d.date}
                // The whole column takes the drop, so a drop over another booking still reaches
                // the server check (and gets its reason) instead of being swallowed by the card.
                onDragOver={(e) => {
                  e.preventDefault();
                  setOver(`${d.date} ${hhmm(slotAt(e))}`);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(null);
                  const m = slotAt(e);
                  const it = items.find((x) => x.id === e.dataTransfer.getData("text/plain"));
                  if (it) setPending({ item: it, date: d.date, startMin: m, label: `${d.label} ${hhmm(m)}` });
                }}
              >
                {slots.map((m) => {
                  const label = `${d.label} ${hhmm(m)}`;
                  return (
                    <div
                      key={m}
                      className={`cal-slot${over === `${d.date} ${hhmm(m)}` ? " is-over" : ""}`}
                      style={{ top: ((m - first) / STEP) * ROW_PX, height: ROW_PX }}
                      data-slot={`${d.date} ${hhmm(m)}`}
                    >
                      <Link className="cal-add" href={`/admin/bookings/new?date=${d.date}&time=${hhmm(m)}`} aria-label={`New booking ${label}`} tabIndex={-1}>
                        +
                      </Link>
                    </div>
                  );
                })}
                {placed.map(({ it, lane }) => (
                  <Link
                    key={it.id}
                    href={`/admin/bookings/${it.id}`}
                    className={`cal-item status-${it.status}`}
                    draggable
                    onDragEnd={() => setOver(null)}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", it.id);
                      grab.current = e.clientY - e.currentTarget.getBoundingClientRect().top;
                      e.dataTransfer.effectAllowed = "move";
                      setResult(null);
                    }}
                    style={{
                      top: ((it.startMin - first) / STEP) * ROW_PX,
                      height: Math.max(ROW_PX, (it.durationMin / STEP) * ROW_PX) - 2,
                      left: `calc(${(lane / width) * 100}% + 2px)`,
                      width: `calc(${100 / width}% - 4px)`,
                    }}
                    data-testid="cal-item"
                    data-ref={it.ref}
                    data-date={it.date}
                    data-start={hhmm(it.startMin)}
                  >
                    <strong>
                      {hhmm(it.startMin)} {it.serviceName}
                    </strong>
                    <span>{it.customer}</span>
                    <span className="cal-staff">{it.staffName ?? "Unassigned"}</span>
                  </Link>
                ))}
              </div>
            );
          })}
        </div>
      </div>
      <dialog ref={dialog} className="cal-dialog" aria-labelledby="move-h" onClose={() => setPending(null)}>
        {pending && (
          <>
            <h2 id="move-h">Move booking {pending.item.ref}?</h2>
            <p>
              {pending.item.serviceName} for {pending.item.customer || "the customer"} to <strong>{pending.label}</strong>.
            </p>
            <p>Should the customer be told about the new time by email?</p>
            <div className="row-actions">
              <button type="button" className="btn btn-small" disabled={busy} onClick={() => move(true)}>
                Move and notify the customer
              </button>
              <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => move(false)}>
                Move without notifying
              </button>
              <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => setPending(null)}>
                Don't move
              </button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
