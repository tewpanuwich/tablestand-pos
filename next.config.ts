import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-hosted in Docker: `next build` produces .next/standalone with its own server.js.
  output: "standalone",
  // PGlite (Postgres compiled to WebAssembly, used for local development) must load from node_modules, not be bundled.
  // @node-rs/argon2 is already on Next's built-in list.
  serverExternalPackages: ["@electric-sql/pglite"],
  // The dev-tools badge sits bottom-left by default, on top of the rail's Lock button.
  devIndicators: { position: "bottom-right" },
  cacheComponents: true,
  partialPrefetching: true,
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
