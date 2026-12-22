"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { holdAction, weekSlotsAction } from "@app/actions/booking";
import { useFormAction } from "@/components/useFormAction";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { formatMoney } from "@/lib/money";
import type { PublicService } from "@/server/catalog";
import type { WeekSlots } from "@/server/booking/availability";

type Size = "sedan" | "suv" | "truck" | "van";
const SIZES: [Size, string][] = [
  ["sedan", "Sedan"],
  ["suv", "SUV"],
  ["truck", "Truck"],
  ["van", "Van"],
];

export type WizardProps = {
  services: PublicService[];
  vehicles: { id: string; label: string; size: Size }[];
  signedIn: boolean;
  mobileOffered: boolean;
  needsZip: boolean;
  defaultAddress: string;
  taxRateBps: number;
  depositCents: number;
  today: string;
  initial: {
    vehicleId: string | null;
    make: string;
    model: string;
    year: string;
    size: Size | "";
    serviceId: string;
    addOnIds: string[];
    location: "shop" | "mobile" | "";
    address: string;
    notes: string;
    /** A time already chosen (coming back from the payment page to change something). */
    pick?: { date: string; start: number } | null;
  };
  notice: string | null;
};

const fmtDate = (d: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
const fmtTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const mondayOf = (d: string) => {
  const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
  return addDays(d, dow === 0 ? -6 : 1 - dow);
};

/** UC-07 steps 2–6 / FR-C4a: vehicle, service and add-ons, location, date and time, notes. */
export function BookingWizard(p: WizardProps) {
  const [vehicleId, setVehicleId] = useState<string>(p.initial.vehicleId ?? (p.vehicles.length ? p.vehicles[0].id : "new"));
  const [make, setMake] = useState(p.initial.make);
  const [model, setModel] = useState(p.initial.model);
  const [year, setYear] = useState(p.initial.year);
  const [newSize, setNewSize] = useState<Size | "">(p.initial.size);
  const [serviceId, setServiceId] = useState(p.initial.serviceId);
  const [addOnIds, setAddOnIds] = useState<string[]>(p.initial.addOnIds);
  const [location, setLocation] = useState<"shop" | "mobile" | "">(p.initial.location || (p.mobileOffered ? "" : "shop"));
  const [address, setAddress] = useState(p.initial.address || p.defaultAddress);
  const [zip, setZip] = useState("");
  const [notes, setNotes] = useState(p.initial.notes);
  const [week, setWeek] = useState(mondayOf(p.initial.pick?.date ?? p.today));
  const [slots, setSlots] = useState<WeekSlots | null>(null);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [pick, setPick] = useState<{ date: string; start: number } | null>(p.initial.pick ?? null);
  // Review F17: what is still missing, shown in its own step after a press of Continue.
  const [showMissing, setShowMissing] = useState(false);
  // Review F18: the week the form opened on had no times, so it moved to the first open week.
  const [jumpedFrom, setJumpedFrom] = useState<string | null>(null);
  const autoJump = useRef(!p.initial.pick);
  // A week the customer chose is never replaced by the automatic jump.
  const goWeek = (w: string) => {
    autoJump.current = false;
    setJumpedFrom(null);
    setWeek(w);
  };
  const stepRefs = {
    vehicle: useRef<HTMLFieldSetElement>(null),
    service: useRef<HTMLFieldSetElement>(null),
    where: useRef<HTMLFieldSetElement>(null),
    time: useRef<HTMLFieldSetElement>(null),
  };
  const [loading, startLoading] = useTransition();
  const { state, dispatch, onSubmit, pending } = useFormAction(holdAction);
  const e = state.errors ?? {};

  const saved = p.vehicles.find((v) => v.id === vehicleId);
  const size: Size | "" = saved ? saved.size : newSize;
  const service = p.services.find((s) => s.id === serviceId);
  const chosenAddOns = useMemo(() => (service ? service.addOns.filter((a) => addOnIds.includes(a.id)) : []), [service, addOnIds]);
  const duration = service ? service.durationMin + chosenAddOns.reduce((t, a) => t + a.extraMin, 0) : 0;
  const subtotal = service && size ? service.prices[size] + chosenAddOns.reduce((t, a) => t + a.priceCents, 0) : null;
  const total = subtotal === null ? null : subtotal + Math.round((subtotal * p.taxRateBps) / 10_000);

  // Drop add-ons that the newly chosen service doesn't offer.
  useEffect(() => {
    if (service) setAddOnIds((ids) => ids.filter((id) => service.addOns.some((a) => a.id === id)));
  }, [service]);

  // Live availability for the chosen week (step 5).
  const addOnKey = chosenAddOns.map((a) => a.id).join(",");
  useEffect(() => {
    if (!serviceId || !size) {
      setSlots(null);
      return;
    }
    let live = true;
    setSlots(null); // never show the previous week's times while the new week loads
    startLoading(async () => {
      const r = await weekSlotsAction({ serviceId, size, addOnIds: addOnKey ? addOnKey.split(",") : [], weekStart: week });
      if (!live) return;
      if ("error" in r) {
        setSlots(null);
        setSlotError(r.error);
      } else {
        setSlots(r);
        setSlotError(null);
        // Open on the first week with times (once, before the customer moves between weeks).
        if (autoJump.current) {
          autoJump.current = false;
          if (r.days.every((d) => d.times.length === 0) && r.nextAvailable.length > 0) {
            setJumpedFrom(week);
            setWeek(mondayOf(r.nextAvailable[0]));
          }
        }
        // Keep the chosen time only while it is still offered (it may have been taken meanwhile).
        setPick((p) => (p && r.days.some((d) => d.date === p.date && d.times.includes(p.start)) ? p : null));
      }
    });
    return () => {
      live = false;
    };
  }, [serviceId, size, addOnKey, week, state.at]);

  // Everything still needed, in step order: [step, message, short label for the summary bar].
  const missing: ["vehicle" | "service" | "where" | "time", string, string][] = [];
  if (!size) missing.push(["vehicle", "Choose your vehicle and its size.", "vehicle size"]);
  if (!service) missing.push(["service", "Choose a service.", "service"]);
  if (!location) missing.push(["where", "Choose shop drop-off or mobile service.", "where"]);
  else if (location === "mobile" && address.trim().length < 5) missing.push(["where", "Enter the address where we should come.", "address"]);
  else if (location === "mobile" && p.needsZip && !zip.trim()) missing.push(["where", "Enter the ZIP or postcode.", "ZIP or postcode"]);
  if (!pick) missing.push(["time", "Choose a date and time.", "date and time"]);
  const stepError = (step: string) => {
    const m = showMissing ? missing.find(([s]) => s === step) : undefined;
    return m ? (
      <p className="field-error wiz-step-error" role="alert">
        {m[1]}
      </p>
    ) : null;
  };

  function check(ev: React.FormEvent<HTMLFormElement>) {
    if (missing.length) {
      ev.preventDefault();
      setShowMissing(true);
      // Take the customer to the first thing missing, where its message now shows.
      const el = stepRefs[missing[0][0]].current;
      el?.scrollIntoView({ block: "start", behavior: document.documentElement.dataset.motion === "reduced" ? "auto" : "smooth" });
      el?.focus({ preventScroll: true });
      return;
    }
    onSubmit(ev);
  }

  const thisWeek = mondayOf(p.today);
  return (
    <form action={dispatch} onSubmit={check} className="wizard" noValidate>
      <FormMessages error={state.error} />
      {p.notice && (
        <div className="form-error" role="alert">
          {p.notice}
        </div>
      )}

      <fieldset className="wiz-step" ref={stepRefs.vehicle} tabIndex={-1}>
        <legend>1. Your vehicle</legend>
        {p.vehicles.length > 0 && (
          <div className="choices">
            {p.vehicles.map((v) => (
              <label key={v.id} className="choice">
                <input type="radio" name="vehiclePick" value={v.id} checked={vehicleId === v.id} onChange={() => setVehicleId(v.id)} /> {v.label}
              </label>
            ))}
            <label className="choice">
              <input type="radio" name="vehiclePick" value="new" checked={vehicleId === "new"} onChange={() => setVehicleId("new")} /> Another vehicle
            </label>
          </div>
        )}
        <input type="hidden" name="vehicleId" value={saved ? saved.id : ""} />
        {!saved && (
          <>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="w-make">Make</label>
                <input id="w-make" name="make" value={make} onChange={(x) => setMake(x.target.value)} maxLength={40} aria-invalid={e.make ? true : undefined} />
                {e.make && <span className="field-error">{e.make}</span>}
              </div>
              <div className="field">
                <label htmlFor="w-model">Model</label>
                <input id="w-model" name="model" value={model} onChange={(x) => setModel(x.target.value)} maxLength={40} aria-invalid={e.model ? true : undefined} />
                {e.model && <span className="field-error">{e.model}</span>}
              </div>
              <div className="field">
                <label htmlFor="w-year">Year (optional)</label>
                <input id="w-year" name="year" value={year} onChange={(x) => setYear(x.target.value)} inputMode="numeric" maxLength={4} />
              </div>
            </div>
            <fieldset className="plain">
              <legend>Size</legend>
              <div className="choices">
                {SIZES.map(([v, l]) => (
                  <label key={v} className="choice">
                    <input type="radio" name="size" value={v} checked={newSize === v} onChange={() => setNewSize(v)} /> {l}
                  </label>
                ))}
              </div>
              {e.size && <span className="field-error">{e.size}</span>}
            </fieldset>
          </>
        )}
        {saved && <input type="hidden" name="size" value={saved.size} />}
        {stepError("vehicle")}
      </fieldset>

      <fieldset className="wiz-step" ref={stepRefs.service} tabIndex={-1}>
        <legend>2. Service</legend>
        {p.services.length === 0 && <p className="muted">No services are available to book right now.</p>}
        <div className="wiz-services">
          {p.services.map((s) => (
            <label key={s.id} className="wiz-service" data-testid={`wiz-service-${s.name}`}>
              <input type="radio" name="serviceId" value={s.id} checked={serviceId === s.id} onChange={() => setServiceId(s.id)} />
              <span className="wiz-service-name">{s.name}</span>
              <span className="wiz-service-meta">
                <span data-testid="wiz-price">{size ? formatMoney(s.prices[size]) : `from ${formatMoney(Math.min(...Object.values(s.prices)))}`}</span> · {s.durationMin} min
              </span>
            </label>
          ))}
        </div>
        {e.service && <span className="field-error">{e.service}</span>}
        {stepError("service")}
        {service && service.addOns.length > 0 && (
          <fieldset className="plain">
            <legend>Add-ons</legend>
            {service.addOns.map((a) => (
              <label key={a.id} className="check-line">
                <input
                  type="checkbox"
                  name="addOnIds"
                  value={a.id}
                  checked={addOnIds.includes(a.id)}
                  onChange={(x) => setAddOnIds((ids) => (x.target.checked ? [...ids, a.id] : ids.filter((i) => i !== a.id)))}
                />{" "}
                {a.name} (+{formatMoney(a.priceCents)}
                {a.extraMin ? `, +${a.extraMin} min` : ""})
              </label>
            ))}
          </fieldset>
        )}
        {total !== null && (
          <p className="wiz-total" aria-live="polite">
            Price: <strong data-testid="wiz-total">{formatMoney(total)}</strong> · about {duration} min
          </p>
        )}
      </fieldset>

      <fieldset className="wiz-step" ref={stepRefs.where} tabIndex={-1}>
        <legend>3. Where</legend>
        <div className="choices">
          <label className="choice">
            <input type="radio" name="location" value="shop" checked={location === "shop"} onChange={() => setLocation("shop")} /> Shop drop-off
          </label>
          {p.mobileOffered && (
            <label className="choice">
              <input type="radio" name="location" value="mobile" checked={location === "mobile"} onChange={() => setLocation("mobile")} /> Mobile service (we come to you)
            </label>
          )}
        </div>
        {location === "mobile" && (
          <div className="form-grid">
            <div className="field">
              <label htmlFor="w-address">Address</label>
              <input id="w-address" name="address" value={address} onChange={(x) => setAddress(x.target.value)} maxLength={200} autoComplete="street-address" aria-invalid={e.address ? true : undefined} />
              {e.address && <span className="field-error">{e.address}</span>}
            </div>
            {p.needsZip && (
              <div className="field">
                <label htmlFor="w-zip">ZIP or postcode</label>
                <input id="w-zip" name="zip" value={zip} onChange={(x) => setZip(x.target.value)} maxLength={10} autoComplete="postal-code" aria-invalid={e.zip ? true : undefined} />
                {e.zip && <span className="field-error">{e.zip}</span>}
              </div>
            )}
          </div>
        )}
        {e.location && <span className="field-error">{e.location}</span>}
        {stepError("where")}
      </fieldset>

      <fieldset className="wiz-step" ref={stepRefs.time} tabIndex={-1}>
        <legend>4. Date and time</legend>
        {!service || !size ? (
          <p className="muted">Choose your vehicle and a service to see open times.</p>
        ) : (
          <>
            <div className="wiz-week row-actions">
              <button type="button" className="btn btn-ghost btn-small" disabled={week <= thisWeek || loading} onClick={() => goWeek(addDays(week, -7))}>
                Previous week
              </button>
              <strong data-testid="wiz-week">Week of {fmtDate(week)}</strong>
              <button type="button" className="btn btn-ghost btn-small" disabled={loading} onClick={() => goWeek(addDays(week, 7))}>
                Next week
              </button>
            </div>
            {jumpedFrom && week !== jumpedFrom && (
              <p className="muted wiz-jumped" role="status">
                The week of {fmtDate(jumpedFrom)} is full, so this shows the first week with open times.
              </p>
            )}
            {slotError && <p className="field-error">{slotError}</p>}
            {loading && !slots && <p className="muted">Loading open times…</p>}
            {slots && (
              <div className="wiz-days" data-week={week}>
                {slots.days.every((d) => d.times.length === 0) ? (
                  <div className="wiz-none" role="status">
                    <p>No open times this week.</p>
                    {slots.nextAvailable.length > 0 ? (
                      <>
                        <p>Next available dates:</p>
                        <div className="row-actions">
                          {slots.nextAvailable.map((d) => (
                            <button key={d} type="button" className="btn btn-ghost btn-small" onClick={() => goWeek(mondayOf(d))}>
                              {fmtDate(d)}
                            </button>
                          ))}
                        </div>
                      </>
                    ) : (
                      <p className="muted">There are no open times in the booking window. Please call us.</p>
                    )}
                  </div>
                ) : (
                  slots.days.map((d) => (
                    <fieldset key={d.date} className="wiz-day" data-date={d.date} disabled={d.times.length === 0}>
                      <legend>{fmtDate(d.date)}</legend>
                      {d.times.length === 0 ? (
                        <span className="muted">No times</span>
                      ) : (
                        // On phones each day is one row that scrolls sideways (review F20).
                        <div className="wiz-times">
                          {d.times.map((t) => (
                            <label key={t} className="time-chip">
                              <input type="radio" name="slot" value={`${d.date}|${t}`} checked={pick?.date === d.date && pick.start === t} onChange={() => setPick({ date: d.date, start: t })} />
                              {fmtTime(t)}
                            </label>
                          ))}
                        </div>
                      )}
                    </fieldset>
                  ))
                )}
              </div>
            )}
          </>
        )}
        <input type="hidden" name="date" value={pick?.date ?? ""} />
        <input type="hidden" name="startMin" value={pick ? String(pick.start) : ""} />
        {e.time && <span className="field-error">{e.time}</span>}
        {stepError("time")}
      </fieldset>

      <fieldset className="wiz-step">
        <legend>5. Notes (optional)</legend>
        <div className="field">
          <label htmlFor="w-notes">Anything we should know?</label>
          <textarea id="w-notes" name="notes" rows={3} maxLength={1000} value={notes} onChange={(x) => setNotes(x.target.value)} />
        </div>
      </fieldset>

      {!p.signedIn && <p className="muted hint">You don&apos;t need an account. You can create one after booking.</p>}
      {/* Review F20: what has been chosen so far, with Continue, kept at the bottom of the screen. */}
      <div className="wiz-bar" data-testid="wiz-bar">
        <p className="wiz-bar-summary" aria-live="polite">
          {service ? <strong>{service.name}</strong> : <span className="muted">No service chosen</span>}
          {pick && <span> · {fmtDate(pick.date).replace(/ \d{4}$/, "")} {fmtTime(pick.start)}</span>}
          {total !== null && <span> · {formatMoney(total)}</span>}
          {missing.length > 0 && <span className="wiz-bar-next"> Still to choose: {missing.map((m) => m[2]).join(", ")}</span>}
        </p>
        <SubmitButton pending={pending}>Continue to summary</SubmitButton>
      </div>
    </form>
  );
}
