/**
 * Global test setup — runs once before all backend test suites.
 *
 * Creates a fresh isolated SQLite database at prisma/test.db,
 * materializes the current Prisma schema from empty, and tears down after all tests.
 */
import { execSync } from "child_process";
import path from "path";
import { beforeAll, afterAll, vi } from "vitest";

const TEST_DB_PATH = path.resolve(process.cwd(), "prisma", "test.db");
const TEST_DB = `file:${TEST_DB_PATH.replace(/\\/g, "/")}`;

// Inject test env vars before any module is imported
Object.assign(process.env, {
  DATABASE_URL: TEST_DB,
  ENCRYPTION_KEY: "test-encryption-key-32-chars-lo!",
  NODE_ENV: "test",
});

beforeAll(() => {
  const nodeBin = process.execPath; // e.g. /opt/homebrew/bin/node
  const prismaEntry = path.resolve(process.cwd(), "node_modules/prisma/build/index.js");
  execSync(
    `rm -f "${TEST_DB_PATH}" && "${nodeBin}" "${prismaEntry}" migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script | sqlite3 "${TEST_DB_PATH}"`,
    {
      env: { ...process.env, DATABASE_URL: TEST_DB },
      stdio: "pipe",
    },
  );
});

afterAll(async () => {
  // No-op: keep test.db for inspection if needed.
  // Data is cleared between tests via cleanDb() in each suite's beforeEach.
});

// Silence console.log/warn in tests unless VERBOSE is set
if (!process.env.VERBOSE) {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
}
