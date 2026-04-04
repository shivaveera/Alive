import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    setupFiles: ["./src/tests/setup.ts"],
    include: ["src/tests/**/*.test.ts"],
    testTimeout: 30_000,   // AI mocks may take time
    hookTimeout: 30_000,
    fileParallelism: false,           // run files serially — single SQLite test DB
    sequence: { concurrent: false }, // run tests within each file serially
  },
  resolve: {
    alias: {
      "~": path.resolve(__dirname, "./src"),
    },
  },
});
