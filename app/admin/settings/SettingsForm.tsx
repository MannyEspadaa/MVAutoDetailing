"use client";
import { useFormAction } from "@/components/useFormAction";
import { Field } from "@/components/Field";
import { Checkbox, FileField, TextArea } from "@/components/FormFields";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import type { FormState } from "@/lib/form";
import { saveBusinessAction } from "@app/actions/admin-site";

export type SettingsValues = {
  businessName: string;
  phone: string;
  businessEmail: string;
  address: string;
  mapLat: string;
  mapLng: string;
  mobileOffered: boolean;
  socialLinks: string;
  logoUrl: string | null;
  deposit: string;
  taxRate: string;
  cutoffHours: string;
  cancelFee: string;
  serviceAreaZips: string;
};

export function SettingsForm({ v }: { v: SettingsValues }) {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(saveBusinessAction);
  const e = s.errors ?? {};
  return (
    <form action={act} onSubmit={onSubmit} className="admin-form" noValidate>
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <Field name="businessName" label="Business name" defaultValue={v.businessName} error={e.businessName} maxLength={80} required />
      {v.logoUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={v.logoUrl} alt="Current logo" style={{ maxHeight: 60, background: "#0b0b0c", padding: 6, borderRadius: 6 }} />
      )}
      <FileField name="logo" label={v.logoUrl ? "Replace logo" : "Logo"} error={e.logo} />
      {v.logoUrl && <Checkbox name="removeLogo" label="Remove the logo (the business name is shown instead)" />}
      <Field
        name="phone"
        label="Business phone"
        type="tel"
        defaultValue={v.phone}
        error={e.phone}
        hint="Used for the call and text buttons, for example +1 555 0100."
        autoComplete="off"
      />
      <Field
        name="businessEmail"
        label="Business email"
        type="email"
        defaultValue={v.businessEmail}
        error={e.businessEmail}
        hint="Contact-form enquiries are emailed here. Blank: they go to every admin."
        autoComplete="off"
      />
      <Field name="address" label="Address" defaultValue={v.address} error={e.address} maxLength={200} />
      <div className="form-grid">
        <Field name="mapLat" label="Map latitude" inputMode="decimal" defaultValue={v.mapLat} error={e.mapLat} hint="Optional, for the map pin." />
        <Field name="mapLng" label="Map longitude" inputMode="decimal" defaultValue={v.mapLng} error={e.mapLng} />
      </div>
      <Checkbox name="mobileOffered" label="We offer mobile detailing at the customer's address" defaultChecked={v.mobileOffered} />
      <TextArea
        name="socialLinks"
        label="Social links"
        hint="One per line: Label | https://…"
        defaultValue={v.socialLinks}
        error={e.socialLinks}
        rows={4}
      />
      <fieldset className="plain">
        <legend>Online booking</legend>
        <div className="form-grid">
          <Field name="deposit" label="Deposit ($)" inputMode="decimal" defaultValue={v.deposit} error={e.deposit} hint="Charged when a customer books. 0 for no deposit." required />
          <Field name="taxRate" label="Tax rate (%)" inputMode="decimal" defaultValue={v.taxRate} error={e.taxRate} hint="Added to the service price. 0 for no tax." />
          <Field name="cutoffHours" label="Cancellation cutoff (hours)" inputMode="numeric" defaultValue={v.cutoffHours} error={e.cutoffHours} hint="Free to cancel or reschedule up to this many hours before the start." />
          <Field name="cancelFee" label="Late cancellation fee ($)" inputMode="decimal" defaultValue={v.cancelFee} error={e.cancelFee} hint="Kept from the deposit when a customer cancels or reschedules inside the cutoff." />
        </div>
        <TextArea
          name="serviceAreaZips"
          label="Mobile service area (ZIP or postcodes)"
          hint="Separate codes with commas. Leave empty to accept any address."
          defaultValue={v.serviceAreaZips}
          error={e.serviceAreaZips}
          rows={2}
        />
      </fieldset>
      <SubmitButton pending={pending}>Save settings</SubmitButton>
    </form>
  );
}
