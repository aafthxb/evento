import withSerwistInit from "@serwist/next";
import type { NextConfig } from "next";

const withSerwist = withSerwistInit({
  swSrc: "src/app/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
});

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://passiffy-backend.onrender.com https://evento-qpyi.onrender.com http://127.0.0.1:8000 http://localhost:8000 https://*.supabase.co",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join("; ");

const SECURITY_HEADERS = [
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(), geolocation=()",
  },
  {
    key: "Content-Security-Policy",
    value: CONTENT_SECURITY_POLICY,
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  productionBrowserSourceMaps: false,
  async headers() {
    return [
      {
        source: "/reset-password",
        headers: [
          ...SECURITY_HEADERS.filter((h) => h.key !== "Referrer-Policy"),
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        source: "/((?!reset-password).*)",
        headers: SECURITY_HEADERS,
      },
    ];
  },
  async redirects() {
    return [
      { source: "/admin/roles", destination: "/roles", permanent: true },
      { source: "/admin/roles/:path*", destination: "/roles/:path*", permanent: true },
      { source: "/admin/logs", destination: "/logs", permanent: true },
      { source: "/admin/logs/:path*", destination: "/logs/:path*", permanent: true },
      { source: "/admin/communities", destination: "/communities", permanent: true },
      { source: "/admin/communities/:path*", destination: "/communities/:path*", permanent: true },
      { source: "/admin/accounts", destination: "/accounts", permanent: true },
      { source: "/admin/accounts/:path*", destination: "/accounts/:path*", permanent: true },
    ];
  },
};

export default withSerwist(nextConfig);
