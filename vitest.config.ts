import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Explicit bindings: tests never read .dev.vars or call the real AI.
export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      main: "./src/index.ts",
      miniflare: {
        compatibilityDate: "2026-12-17",
        compatibilityFlags: ["nodejs_compat"],
        d1Databases: ["DB"],
        r2Buckets: ["COVERS"],
        ratelimits: { LOGIN_LIMITER: { namespace_id: "1", simple: { limit: 10, period: 60 } } },
        bindings: {
          APP_PASSWORD: "test-password-123",
          SESSION_SECRET: "tests-only-".repeat(4),
          TEST_MIGRATIONS: await readD1Migrations("./migrations"),
        },
      },
    })),
  ],
  test: { setupFiles: ["./test/setup.ts"], include: ["test/*.test.ts"] },
});
