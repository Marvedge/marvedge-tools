
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // proxy.ts skips /api, and several route handlers build their own Response
  // without security headers. Apply nosniff to every API response here (B0039).
  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: [{ key: "X-Content-Type-Options", value: "nosniff" }],
      },
    ];
  },
  experimental: {
    agentFeedback: true,
    serverActions: {
      bodySizeLimit: "40mb",
    },
  },
  // Disabled so RootLayout can read per-request x-nonce via headers() for strict-dynamic CSP
  cacheComponents: false,
  partialPrefetching: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
