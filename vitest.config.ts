import { defineConfig } from "vitest/config";
import path from "node:path";

const root = import.meta.dirname;

export default defineConfig({
  resolve: { alias: { "@app": path.resolve(root, "app"), "@": path.resolve(root, "src") } },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    setupFiles: ["tests/unit/setup.ts"],
    pool: "forks",
    testTimeout: 60_000,
    // Each test starts on a fresh in-memory PostgreSQL; the first one per file opens and migrates it.
    hookTimeout: 60_000,
  },
});
