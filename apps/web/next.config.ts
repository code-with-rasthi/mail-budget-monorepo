import { join } from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A self-contained server in .next/standalone for the Docker image (apps/web/Dockerfile).
  output: "standalone",
  // Trace from the monorepo root so pnpm's hoisted packages are copied too.
  outputFileTracingRoot: join(import.meta.dirname, "../.."),
  cacheComponents: true,
  partialPrefetching: true,
  redirects: () => [
    {
      source: "/templates/noma/articles",
      destination: "/templates/noma/newsletter",
      permanent: false,
    },
    {
      source: "/templates/journia/contact",
      destination: "/templates/journia/advertise#inquiry",
      permanent: false,
    },
    {
      source: "/templates/flywill/:path*",
      destination: "/templates/cloudline/:path*",
      permanent: true,
    },
  ],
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
