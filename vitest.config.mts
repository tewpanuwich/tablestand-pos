import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    env: { DATABASE_URL: "pglite://memory", JWT_SECRET: "test-secret-at-least-32-characters-long!!", PIN_PEPPER: "test-pepper" },
    testTimeout: 30_000,
    hookTimeout: 30_000, // each file starts its own in-memory Postgres and runs every migration before its tests
  },
});
