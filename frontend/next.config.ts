import withSerwistInit from "@serwist/next";
import type { NextConfig } from "next";

const withSerwist = withSerwistInit({
  swSrc: "src/app/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
});

const nextConfig: NextConfig = {
  reactStrictMode: true,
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
