"use client";
import { useEffect, useState } from "react";
import { Field } from "@/components/Field";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { useFormAction } from "@/components/useFormAction";
import { walkInAction } from "@app/actions/admin-bookings";

type Svc = { id: string; name: string; addOns: { id: string; name: string }[] };

export function WalkInForm(p: { date: string; time: string; services: Svc[]; sizes: { value: string; label: string }[]; staff: { id: string; label: string }[]; mobile: boolean }) {
  const { state: s, dispatch, onSubmit, pending } = useFormAction(walkInAction);
  const e = s.errors ?? {};
  const [serviceId, setServiceId] = useState(p.services[0]?.id ?? "");
  const [location, setLocation] = useState("shop");
  const svc = p.services.find((x) => x.id === serviceId);
  useEffect(() => {
    if (s.ok && s.redirectTo) window.location.assign(s.redirectTo);
  }, [s]);
  const sel = (name: string, label: string, children: React.ReactNode, extra: React.SelectHTMLAttributes<HTMLSelectElement> = {}) => (
    <div className="field">
      <label htmlFor={`w-${name}`}>{label}</label>
      <select id={`w-${name}`} name={name} aria-invalid={e[name] ? true : undefined} {...extra}>
        {children}
      </select>
      {e[name] && (
        <span className="field-error" role="alert">
          {e[name]}
        </span>
      )}
    </div>
  );
  return (
    <form action={dispatch} onSubmit={onSubmit} className="admin-form" noValidate>
      <FormMessages error={s.error} />
      <fieldset>
        <legend>Customer</legend>
        <div className="form-grid">
          <Field name="name" label="Name" error={e.name} maxLength={80} autoComplete="off" />
          <Field name="phone" label="Phone" type="tel" error={e.phone} autoComplete="off" />
          <Field name="customerEmail" label="Email (optional)" type="email" error={e.customerEmail} autoComplete="off" hint="If it matches a customer account, the booking is added to it." />
        </div>
      </fieldset>
      <fieldset>
        <legend>Vehicle and service</legend>
        <div className="form-grid">
          <Field name="make" label="Make (optional)" error={e.make} maxLength={40} autoComplete="off" />
          <Field name="model" label="Model (optional)" maxLength={40} autoComplete="off" />
          {sel(
            "size",
            "Size",
            <>
              <option value="">Choose a size</option>
              {p.sizes.map((z) => (
                <option key={z.value} value={z.value}>
                  {z.label}
                </option>
              ))}
            </>,
            { defaultValue: "" },
          )}
          {sel(
            "serviceId",
            "Service",
            p.services.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            )),
            { value: serviceId, onChange: (ev) => setServiceId(ev.target.value) },
          )}
        </div>
        {svc && svc.addOns.length > 0 && (
          <fieldset className="checks">
            <legend>Add-ons</legend>
            {svc.addOns.map((a) => (
              <label key={a.id} className="check">
                <input type="checkbox" name="addOnIds" value={a.id} /> {a.name}
              </label>
            ))}
            {e.addOnIds && (
              <span className="field-error" role="alert">
                {e.addOnIds}
              </span>
            )}
          </fieldset>
        )}
      </fieldset>
      <fieldset>
        <legend>When and where</legend>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="w-date">Date</label>
            <input id="w-date" type="date" name="date" defaultValue={p.date} />
          </div>
          <div className="field">
            <label htmlFor="w-time">Start time</label>
            <input id="w-time" type="time" name="time" step={1800} defaultValue={p.time} aria-invalid={e.time ? true : undefined} />
            {e.time && (
              <span className="field-error" role="alert">
                {e.time}
              </span>
            )}
          </div>
          {sel(
            "staffId",
            "Assign to",
            <>
              <option value="">Nobody yet</option>
              {p.staff.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </>,
            { defaultValue: "" },
          )}
          {sel(
            "location",
            "Where",
            <>
              <option value="shop">At the shop</option>
              {p.mobile && <option value="mobile">Mobile, at the customer's address</option>}
            </>,
            { value: location, onChange: (ev) => setLocation(ev.target.value) },
          )}
        </div>
        {location === "mobile" && <Field name="address" label="Address" error={e.address} maxLength={200} autoComplete="off" />}
        <div className="field">
          <label htmlFor="w-notes">Notes from the customer (optional)</label>
          <textarea id="w-notes" name="notes" rows={2} maxLength={1000} />
        </div>
      </fieldset>
      <SubmitButton pending={pending}>Add booking</SubmitButton>
    </form>
  );
}
