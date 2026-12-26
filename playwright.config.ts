import { defineConfig, devices } from "@playwright/test";
import { PORT, SESSION_FILE } from "./test/e2e/settings";

/** Browser tests against a local Worker with an empty database and test-only settings. */
export default defineConfig({
  testDir: "test/e2e",
  // Both projects share one database, so tests run one at a time.
  workers: 1,
  outputDir: `test-results/${PORT}`,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  projects: [
    { name: "session", testMatch: "session.setup.ts" },
    { name: "desktop", use: { ...devices["Desktop Chrome"], storageState: SESSION_FILE }, dependencies: ["session"] },
    { name: "phone", use: { ...devices["Pixel 7"], storageState: SESSION_FILE }, dependencies: ["session"] },
  ],
  webServer: {
    command: `node test/e2e/server.mjs ${PORT}`,
    url: `http://localhost:${PORT}/`,
    timeout: 60_000,
  },
});
