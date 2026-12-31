import type { NextConfig } from "next";

/* Reported in the browser console only, for now: nothing is blocked. Inline scripts have to stay allowed while the public
   pages are static (a nonce would make every page dynamic), so the gain is in the other rules: no foreign script or frame,
   no <base>, no plugins. img-src is open because blog posts may show pictures from other sites. */
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  // popups (hosting control panel, trust seal) still open; other sites cannot keep a handle on our window
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
];

const nextConfig: NextConfig = {
  reactCompiler: true,
  poweredByHeader: false,
  // native/WASM drivers load at runtime from node_modules instead of being bundled
  serverExternalPackages: ["@electric-sql/pglite", "postgres", "undici", "nodemailer", "ws"],
  typedRoutes: true,
  // the 404 of addresses no route matches: with a root layout per language there is no common layout to render it in
  experimental: { globalNotFound: true },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // previews of customers' projects and identity documents send a stricter policy of their own
      { source: "/((?!api/build/preview/|api/admin/kyc/).*)", headers: [{ key: "Content-Security-Policy-Report-Only", value: csp }] },
      // font files carry a version in their name, so they can be cached for good
      { source: "/fonts/:file*.woff2", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    ];
  },
};

export default nextConfig;
