import type { MetadataRoute } from "next";
import { appUrl } from "@/lib/notify/outbox";
import { POLICY_KEYS } from "@/lib/settings";

export const dynamic = "force-dynamic";

// NFR-12: public pages only. Dashboards, sign-in forms and APIs are left out.
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: appUrl("/"), changeFrequency: "weekly", priority: 1 },
    ...POLICY_KEYS.map((k) => ({ url: appUrl(`/policies/${k}`), changeFrequency: "yearly" as const, priority: 0.3 })),
  ];
}
