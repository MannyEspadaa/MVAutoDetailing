import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPublicData } from "@/server/public-data";
import { POLICY_KEYS, POLICY_TITLE, type PolicyKey } from "@/lib/settings";

export const dynamic = "force-dynamic";

const isKey = (k: string): k is PolicyKey => (POLICY_KEYS as readonly string[]).includes(k);

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }): Promise<Metadata> {
  const { key } = await params;
  if (!isKey(key)) return {};
  const { site } = await getPublicData();
  return {
    title: { absolute: `${POLICY_TITLE[key]} | ${site.businessName}` },
    description: `${POLICY_TITLE[key]} for ${site.businessName}.`,
    alternates: { canonical: `/policies/${key}` },
  };
}

// FR-H14 / NFR-11a: cancellation, privacy and terms pages, text from site content (FR-A12).
export default async function PolicyPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  if (!isKey(key)) notFound();
  const { site } = await getPublicData();
  const text = site.policies[key].trim();
  return (
    <article className="wrap narrow prose">
      <h1>{POLICY_TITLE[key]}</h1>
      {text ? (
        text.split(/\n\s*\n/).map((para, i) => <p key={i}>{para}</p>)
      ) : (
        <p className="muted">
          {site.businessName} hasn&apos;t published this policy online yet.
          {site.phone && ` Call ${site.phone} for a copy.`}
        </p>
      )}
    </article>
  );
}
