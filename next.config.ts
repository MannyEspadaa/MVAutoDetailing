import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite", "@node-rs/argon2", "pg", "sharp"],
  poweredByHeader: false,
  // Standard protections on every response: no framing of the site by other sites (clickjacking,
  // which matters most for the dashboard), no guessing of file types, and only the origin sent to
  // other sites in the Referer header. The map embed is a frame inside this site, so it is unaffected.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  // forbidden() gives refused pages a real 403 response (NFR-7, TC-074).
  // Uploads go through server actions; the default 1 MB body limit is too small for photos.
  // Each image is still capped at 8 MB in src/lib/media.ts.
  experimental: { authInterrupts: true, serverActions: { bodySizeLimit: "20mb" } },
};

export default config;
