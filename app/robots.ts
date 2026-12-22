import type { MetadataRoute } from "next";
import { appUrl } from "@/lib/notify/outbox";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/admin", "/account", "/api", "/book"] },
    sitemap: appUrl("/sitemap.xml"),
  };
}
