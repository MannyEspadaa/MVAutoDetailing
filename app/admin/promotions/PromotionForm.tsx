"use client";
import { Field } from "@/components/Field";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import { useFormAction } from "@/components/useFormAction";
import { createPromotionAction, deletePromotionAction, updatePromotionAction } from "@app/actions/admin-promotions";

export type PromotionValues = { id?: string; code: string; kind: "percent" | "amount"; value: string; expiresOn: string; usageLimit: string };

/** FR-A13a: create or edit a discount code (TC-069). */
export function PromotionForm({ v, today }: { v: PromotionValues; today: string }) {
  const { state: s, dispatch, onSubmit, pending } = useFormAction(v.id ? updatePromotionAction : createPromotionAction);
  const e = s.errors ?? {};
  return (
    <form action={dispatch} onSubmit={onSubmit} noValidate data-testid="promotion-form">
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      {v.id && <input type="hidden" name="id" value={v.id} />}
      <Field name="code" label="Code" defaultValue={v.code} error={e.code} hint="What the customer types, e.g. SPRING10. Letters, numbers and hyphens." autoComplete="off" />
      <fieldset className="choice-group">
        <legend>Discount type</legend>
        <label className="check">
          <input type="radio" name="kind" value="percent" defaultChecked={v.kind === "percent"} /> Percent off
        </label>
        <label className="check">
          <input type="radio" name="kind" value="amount" defaultChecked={v.kind === "amount"} /> Amount off ($)
        </label>
        {e.kind && <span className="field-error">{e.kind}</span>}
      </fieldset>
      <Field name="value" label="Discount (percent or dollars)" defaultValue={v.value} error={e.value} inputMode="decimal" />
      <Field name="expiresOn" label="Expires after (optional)" type="date" min={today} defaultValue={v.expiresOn} error={e.expiresOn} hint="The last day the code works. Blank: no expiry." />
      <Field name="usageLimit" label="Usage limit (optional)" defaultValue={v.usageLimit} error={e.usageLimit} inputMode="numeric" hint="How many times it can be used in total. Blank: no limit." />
      <SubmitButton pending={pending}>{v.id ? "Save code" : "Create code"}</SubmitButton>
    </form>
  );
}

export function DeletePromotionForm({ id, code }: { id: string; code: string }) {
  const { state: s, dispatch, onSubmit, pending } = useFormAction(deletePromotionAction);
  return (
    <form
      action={dispatch}
      onSubmit={(ev) => {
        if (!window.confirm(`Delete ${code}? This can't be undone.`)) {
          ev.preventDefault();
          return;
        }
        onSubmit(ev);
      }}
    >
      <FormMessages error={s.error} />
      <input type="hidden" name="id" value={id} />
      <button type="submit" className="btn btn-ghost" disabled={pending}>
        Delete {code}
      </button>
    </form>
  );
}
