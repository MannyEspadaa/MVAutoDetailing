import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { addOns } from "@/db/schema";
import { requirePage } from "@/server/web";
import { updateAddOnAction } from "@app/actions/admin-catalog";
import { AddOnForm } from "../AddOnForm";

export const metadata: Metadata = { title: "Edit add-on" };

export default async function EditAddOnPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requirePage("manageCatalog", `/admin/add-ons/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [a] = await (await getDb()).select().from(addOns).where(eq(addOns.id, id));
  if (!a) notFound();
  return (
    <>
      <h1>Edit {a.name}</h1>
      <AddOnForm
        action={updateAddOnAction}
        submitLabel="Save changes"
        values={{ id: a.id, name: a.name, price: (a.priceCents / 100).toFixed(a.priceCents % 100 ? 2 : 0), extraMin: String(a.extraMin), active: a.active }}
      />
    </>
  );
}
