"use client";
import { useFormAction } from "@/components/useFormAction";
import { Field } from "@/components/Field";
import { FileField } from "@/components/FormFields";
import { FormMessages } from "@/components/FormMessages";
import { SubmitButton } from "@/components/SubmitButton";
import type { FormState } from "@/lib/form";
import { addGalleryPairAction } from "@app/actions/admin-site";

export function GalleryForm() {
  const { state: s, dispatch: act, onSubmit, pending } = useFormAction(addGalleryPairAction);
  const e = s.errors ?? {};
  return (
    <form action={act} onSubmit={onSubmit} className="admin-form" noValidate key={s.at ?? 0}>
      <FormMessages ok={s.ok} message={s.message} error={s.error} />
      <div className="form-grid">
        <div>
          <FileField name="before" label="Before photo" error={e.before} required />
          <Field name="beforeAlt" label="Before photo description" error={e.beforeAlt} maxLength={200} required />
        </div>
        <div>
          <FileField name="after" label="After photo" error={e.after} required />
          <Field name="afterAlt" label="After photo description" error={e.afterAlt} maxLength={200} required />
        </div>
      </div>
      <Field name="caption" label="Caption (optional)" error={e.caption} maxLength={120} />
      <SubmitButton pending={pending}>Add pair</SubmitButton>
    </form>
  );
}
