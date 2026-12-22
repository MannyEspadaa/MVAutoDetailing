import { NextResponse, type NextRequest } from "next/server";
import { HSTS, httpsRedirectTarget } from "@/lib/https";

// NFR-5 / TC-013 s2: no page content over plain HTTP. With HTTPS_ONLY=1 every plain-HTTP request
// is answered with a permanent redirect to https:// and no content, and every HTTPS response tells
// the browser to use HTTPS from then on (HSTS).
export function proxy(request: NextRequest) {
  const env = { HTTPS_ONLY: process.env.HTTPS_ONLY, TRUSTED_PROXY_HOPS: process.env.TRUSTED_PROXY_HOPS, APP_URL: process.env.APP_URL };
  const target = httpsRedirectTarget(request.nextUrl, request.headers.get("x-forwarded-proto"), env);
  if (target) return NextResponse.redirect(target, 308);
  const res = NextResponse.next();
  if (env.HTTPS_ONLY === "1") res.headers.set("Strict-Transport-Security", HSTS);
  return res;
}
