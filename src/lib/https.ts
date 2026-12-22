/**
 * NFR-5 "HTTPS everywhere" (TC-013 s2). On when HTTPS_ONLY=1, which a production deployment sets.
 *
 * The scheme the visitor used is taken from X-Forwarded-Proto only when TRUSTED_PROXY_HOPS says
 * reverse proxies sit in front of the app (D-26): the TLS-terminating proxy sets it. Without that
 * setting the header is ignored, so a client can't claim "https" over plain HTTP.
 */
export const HSTS = "max-age=63072000; includeSubDomains";

export type HttpsEnv = { HTTPS_ONLY?: string; TRUSTED_PROXY_HOPS?: string; APP_URL?: string };

export function visitorScheme(url: URL, forwardedProto: string | null, env: HttpsEnv): string {
  const hops = Number.parseInt(env.TRUSTED_PROXY_HOPS ?? "", 10);
  if (Number.isInteger(hops) && hops >= 1 && forwardedProto) {
    // Each trusted proxy may append its own value; the outermost trusted one saw the visitor.
    const entries = forwardedProto.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
    const seen = entries[Math.max(0, entries.length - hops)];
    if (seen) return seen;
  }
  return url.protocol.replace(/:$/, "");
}

/** Where a plain-HTTP request must go instead, or null when it may be served. */
export function httpsRedirectTarget(url: URL, forwardedProto: string | null, env: HttpsEnv): string | null {
  if (env.HTTPS_ONLY !== "1") return null;
  if (visitorScheme(url, forwardedProto, env) === "https") return null;
  // The address comes from APP_URL when it is an https address, so a forged Host header can't
  // choose where visitors are sent; otherwise from the request itself.
  let origin = `https://${url.host}`;
  if (env.APP_URL) {
    try {
      const app = new URL(env.APP_URL);
      if (app.protocol === "https:") origin = app.origin;
    } catch {
      // ignore a malformed APP_URL
    }
  }
  return `${origin}${url.pathname}${url.search}`;
}
