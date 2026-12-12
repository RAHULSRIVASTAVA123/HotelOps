import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the repository to project files only.
  agentRules: false,
  // Both database drivers ship native or WASM assets that must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite", "postgres"],
  experimental: {
    // Uploaded identity documents and CSV imports are posted to server actions.
    serverActions: { bodySizeLimit: "4mb" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
