"use client";
import { Field } from "@/components/Field";
import { Checkbox } from "@/components/FormFields";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { useFormAction } from "@/components/useFormAction";
import { deleteAccountAction, requestEmailChangeAction, saveProfileAction } from "@app/actions/account";

export type ProfileValues = { name: string; phone: string; defaultAddress: string; notifyEmail: boolean; notifySms: boolean };

export function ProfileForm({ v }: { v: ProfileValues }) {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(saveProfileAction);
  const e = s.errors ?? {};
  return (
    <form action={act} onSubmit={onSubmit} className="admin-form" noValidate>
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <Field name="name" label="Name" autoComplete="name" defaultValue={v.name} error={e.name} maxLength={80} />
      <Field name="phone" label="Phone" type="tel" autoComplete="tel" defaultValue={v.phone} error={e.phone} />
      <Field
        name="defaultAddress"
        label="Default address for mobile service"
        autoComplete="street-address"
        defaultValue={v.defaultAddress}
        error={e.defaultAddress}
        maxLength={200}
        hint="Filled in for you when you book a mobile visit."
      />
      <fieldset className="plain">
        <legend>Notifications</legend>
        <Checkbox name="notifyEmail" label="Email me about my bookings" defaultChecked={v.notifyEmail} />
        <Checkbox name="notifySms" label="Text me about my bookings" defaultChecked={v.notifySms} hint="Text messages aren't being sent yet; we'll use this choice when they are." />
      </fieldset>
      <SubmitButton pending={pending}>Save profile</SubmitButton>
    </form>
  );
}

export function EmailChangeForm() {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(requestEmailChangeAction);
  const e = s.errors ?? {};
  return (
    <form action={act} onSubmit={onSubmit} className="admin-form" noValidate key={s.at ?? 0}>
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <Field name="newEmail" label="New email address" type="email" autoComplete="email" error={e.newEmail} required />
      <SubmitButton pending={pending}>Send confirmation link</SubmitButton>
    </form>
  );
}

/** FR-C16b: delete the account, after the password and a tick box. */
export function DeleteAccountForm() {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(deleteAccountAction);
  const e = s.errors ?? {};
  return (
    <form action={act} onSubmit={onSubmit} noValidate data-testid="delete-account-form">
      <FormMessages error={s.error} />
      <Field name="password" label="Your password" type="password" autoComplete="current-password" error={e.password} />
      <Checkbox name="confirm" id="f-delete-confirm" label="I understand my account will be deleted and I can't undo this" aria-invalid={e.confirm ? true : undefined} />
      {e.confirm && (
        <p className="field-error" role="alert">
          {e.confirm}
        </p>
      )}
      <SubmitButton pending={pending} className="btn-ghost">
        Delete my account
      </SubmitButton>
    </form>
  );
}
