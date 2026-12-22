import type { Metadata } from "next";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { listAddOns } from "@/server/catalog";
import { createServiceAction } from "@app/actions/admin-catalog";
import { ServiceForm } from "../ServiceForm";

export const metadata: Metadata = { title: "Add service" };

export default async function NewServicePage() {
  await requirePage("manageCatalog", "/admin/services/new");
  const addOns = await listAddOns(await getDb());
  return (
    <>
      <h1>Add service</h1>
      <ServiceForm
        action={createServiceAction}
        addOns={addOns.map((a) => ({ id: a.id, name: a.name, active: a.active }))}
        submitLabel="Save service"
        values={{ name: "", description: "", inclusions: "", durationMin: "", prices: { sedan: "", suv: "", truck: "", van: "" }, active: true, addOnIds: [] }}
      />
    </>
  );
}
