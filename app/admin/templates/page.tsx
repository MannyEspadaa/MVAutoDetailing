import type { Metadata } from "next";
import { getDb } from "@/db";
import { requirePage } from "@/server/web";
import { listTemplates, PLACEHOLDERS } from "@/server/messages";
import { TemplateForm } from "./TemplateForm";

export const metadata: Metadata = { title: "Message templates" };

// FR-A14 / TC-070: the four messages customers get. The next message sent uses the saved wording.
export default async function TemplatesPage() {
  await requirePage("messageTemplates", "/admin/templates");
  const list = await listTemplates(await getDb());
  return (
    <>
      <h1>Message templates</h1>
      <p className="lede muted">These are the emails customers get. They also appear in each customer&apos;s notification center.</p>
      <details className="placeholders">
        <summary>Words in curly brackets are filled in for each booking</summary>
        <dl>
          {Object.entries(PLACEHOLDERS).map(([k, v]) => (
            <div key={k}>
              <dt>
                <code>{`{${k}}`}</code>
              </dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </details>
      {list.map((t) => (
        <TemplateForm key={t.key} k={t.key} label={t.label} subject={t.subject} body={t.body} edited={t.edited} />
      ))}
    </>
  );
}
