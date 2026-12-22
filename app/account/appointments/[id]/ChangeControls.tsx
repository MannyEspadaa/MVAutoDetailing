"use client";
import {
  startTransition,
  useActionState,
  useEffect,
  useState,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import {
  cancelMyBookingAction,
  payBalanceAction,
  rescheduleMyBookingAction,
  rescheduleTimesAction,
  type ChangeState,
} from "@app/actions/booking-changes";
import type { FormState } from "@/lib/form";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";

const fmtDate = (d: string) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${d}T12:00:00Z`));
const fmtTime = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const money = (c: number) =>
  c % 100 === 0 ? `$${c / 100}` : `$${(c / 100).toFixed(2)}`;
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const mondayOf = (d: string) => {
  const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
  return addDays(d, dow === 0 ? -6 : 1 - dow);
};

type Terms = {
  inside: boolean;
  feeCents: number;
  cutoffHours: number;
  refundCents: number;
};

/** The fee notice the customer sees before choosing (UC-08 step 3). */
function FeeNotice({ t, verb }: { t: Terms; verb: "cancel" | "reschedule" }) {
  const back = verb === "cancel" && t.refundCents > 0 ? ` ${money(t.refundCents)} will be refunded to your card.` : "";
  if (!t.inside)
    return (
      <p data-testid={`${verb}-terms`}>
        No fee: it's more than {t.cutoffHours} hours before your appointment.{back}
      </p>
    );
  // Review F-4: inside the cutoff but with nothing to keep (fee set to $0, or the deposit is
  // already used up by an earlier late change).
  if (t.feeCents === 0)
    return (
      <p data-testid={`${verb}-terms`}>
        It's less than {t.cutoffHours} hours before your appointment, but no fee applies.{back}
      </p>
    );
  return (
    <p data-testid={`${verb}-terms`} className="warn">
      It's less than {t.cutoffHours} hours before your appointment, so a{" "}
      {money(t.feeCents)} late-{verb === "cancel" ? "cancellation" : "change"}{" "}
      fee is kept from your deposit.
      {verb === "cancel" && t.refundCents > 0
        ? ` The other ${money(t.refundCents)} is refunded to your card.`
        : ""}
    </p>
  );
}

function useChange(
  action: (p: ChangeState, fd: FormData) => Promise<ChangeState>,
) {
  const [state, dispatch, pending] = useActionState(action, {} as ChangeState);
  const router = useRouter();
  useEffect(() => {
    if (state.ok) router.refresh();
  }, [state.ok, state.at, router]);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(() => dispatch(fd));
  };
  return { state, pending, submit };
}

/** Always rendered in the same place; `terms` is null once the booking can't be changed online. */
export function ChangeControls({
  id,
  terms,
  today,
  durationMin,
}: {
  id: string;
  terms: Terms | null;
  today: string;
  durationMin: number;
}) {
  const [open, setOpen] = useState<null | "cancel" | "reschedule">(null);
  if (!terms && open === null) return null;
  const t = terms ?? {
    inside: false,
    feeCents: 0,
    cutoffHours: 0,
    refundCents: 0,
  };
  return (
    <section className="change-box" aria-labelledby="change-h">
      <h2 id="change-h">Change this booking</h2>
      {open === null && (
        <div className="row-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setOpen("reschedule")}
          >
            Reschedule…
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setOpen("cancel")}
          >
            Cancel booking…
          </button>
        </div>
      )}
      {open === "cancel" && (
        <CancelForm id={id} terms={t} onBack={() => setOpen(null)} />
      )}
      {open === "reschedule" && (
        <RescheduleForm
          id={id}
          terms={t}
          today={today}
          durationMin={durationMin}
          onBack={() => setOpen(null)}
        />
      )}
    </section>
  );
}

function CancelForm({
  id,
  terms,
  onBack,
}: {
  id: string;
  terms: Terms;
  onBack: () => void;
}) {
  const { state, pending, submit } = useChange(cancelMyBookingAction);
  // UC-08 3a: the fee the customer accepts. If it changed meanwhile, the server asks again.
  const fee = state.needsConfirm ? (state.feeCents ?? 0) : terms.feeCents;
  if (state.ok) return <FormMessages {...state} />;
  return (
    <form onSubmit={submit} data-testid="cancel-form">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="acceptFeeCents" value={String(fee)} />
      <FeeNotice
        t={{ ...terms, feeCents: fee, inside: terms.inside || fee > 0 }}
        verb="cancel"
      />
      <FormMessages {...state} />
      <div className="row-actions">
        <SubmitButton className="btn-danger" pending={pending}>
          {fee > 0
            ? `Cancel and pay the ${money(fee)} fee`
            : "Yes, cancel this booking"}
        </SubmitButton>
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          Keep my booking
        </button>
      </div>
    </form>
  );
}

function RescheduleForm({
  id,
  terms,
  today,
  durationMin,
  onBack,
}: {
  id: string;
  terms: Terms;
  today: string;
  durationMin: number;
  onBack: () => void;
}) {
  const { state, pending, submit } = useChange(rescheduleMyBookingAction);
  const thisWeek = mondayOf(today);
  const [week, setWeek] = useState(thisWeek);
  const [slots, setSlots] = useState<{
    days: { date: string; times: number[] }[];
    nextAvailable: string[];
  } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pick, setPick] = useState<{ date: string; start: number } | null>(
    null,
  );
  useEffect(() => {
    let live = true;
    setSlots(null);
    rescheduleTimesAction(id, week).then((r) => {
      if (!live) return;
      if ("days" in r) {
        setSlots(r);
        setErr(null);
      } else setErr(r.error);
    });
    return () => {
      live = false;
    };
  }, [id, week, state.at]);
  const fee = state.needsConfirm ? (state.feeCents ?? 0) : terms.feeCents;
  if (state.ok) return <FormMessages {...state} />;
  return (
    <form onSubmit={submit} data-testid="reschedule-form">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="acceptFeeCents" value={String(fee)} />
      <input type="hidden" name="date" value={pick?.date ?? ""} />
      <input
        type="hidden"
        name="time"
        value={pick ? fmtTime(pick.start) : ""}
      />
      <FeeNotice
        t={{ ...terms, feeCents: fee, inside: terms.inside || fee > 0 }}
        verb="reschedule"
      />
      <p className="muted">
        Pick a new time. Your appointment takes{" "}
        {Math.round(durationMin / 6) / 10} hours.
      </p>
      <div className="wiz-week row-actions">
        <button
          type="button"
          className="btn btn-ghost btn-small"
          disabled={week <= thisWeek}
          onClick={() => setWeek(addDays(week, -7))}
        >
          Previous week
        </button>
        <strong>Week of {fmtDate(week)}</strong>
        <button
          type="button"
          className="btn btn-ghost btn-small"
          onClick={() => setWeek(addDays(week, 7))}
        >
          Next week
        </button>
      </div>
      {err && <p className="field-error">{err}</p>}
      {!slots && !err && <p className="muted">Loading open times…</p>}
      {slots && (
        <div className="wiz-days">
          {slots.days.every((d) => d.times.length === 0) ? (
            <div className="wiz-none" role="status">
              <p>No open times this week.</p>
              {slots.nextAvailable.map((d) => (
                <button
                  key={d}
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={() => setWeek(mondayOf(d))}
                >
                  {fmtDate(d)}
                </button>
              ))}
            </div>
          ) : (
            slots.days.map((d) => (
              <fieldset
                key={d.date}
                className="wiz-day"
                data-date={d.date}
                disabled={d.times.length === 0}
              >
                <legend>{fmtDate(d.date)}</legend>
                {d.times.length === 0 ? (
                  <span className="muted">No times</span>
                ) : (
                  d.times.map((t) => (
                    <label key={t} className="time-chip">
                      <input
                        type="radio"
                        name="slot"
                        checked={pick?.date === d.date && pick.start === t}
                        onChange={() => setPick({ date: d.date, start: t })}
                      />
                      {fmtTime(t)}
                    </label>
                  ))
                )}
              </fieldset>
            ))
          )}
        </div>
      )}
      <FormMessages {...state} />
      <div className="row-actions">
        <SubmitButton pending={pending}>
          {fee > 0
            ? `Move it and pay the ${money(fee)} fee`
            : "Move my booking"}
        </SubmitButton>
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          Keep the current time
        </button>
      </div>
    </form>
  );
}

/** UC-10 / TC-040: pay what's owed with a saved card (D-24) once the vehicle is ready. */
export function PayBalance({
  id,
  dueCents,
  cards,
  available,
}: {
  id: string;
  dueCents: number;
  cards: { id: string; brand: string | null; last4: string }[];
  available: boolean;
}) {
  const [state, dispatch, pending] = useActionState(
    payBalanceAction,
    {} as FormState,
  );
  const router = useRouter();
  useEffect(() => {
    if (state.ok) router.refresh();
  }, [state.ok, state.at, router]);
  if (!available && !state.ok) return null;
  return (
    <section className="change-box" aria-labelledby="pay-h">
      <h2 id="pay-h">Pay the balance</h2>
      {state.ok ? (
        <FormMessages {...state} />
      ) : cards.length === 0 ? (
        <p>
          You have {money(dueCents)} to pay. You can pay at pickup by card or
          cash.
        </p>
      ) : (
        <form
          data-testid="pay-form"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            startTransition(() => dispatch(fd));
          }}
        >
          <input type="hidden" name="id" value={id} />
          <fieldset className="choice-group">
            <legend>Saved card</legend>
            {cards.map((c, i) => (
              <label key={c.id} className="check">
                <input
                  type="radio"
                  name="cardId"
                  value={c.id}
                  defaultChecked={i === 0}
                />{" "}
                {c.brand ?? "Card"} ending {c.last4}
              </label>
            ))}
          </fieldset>
          <FormMessages {...state} />
          <SubmitButton pending={pending}>
            Pay {money(dueCents)} now
          </SubmitButton>
        </form>
      )}
    </section>
  );
}
