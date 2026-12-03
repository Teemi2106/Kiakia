import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

const port = process.env.KIAKIA_FIXTURE_PORT ?? "3212";
const baseURL = `http://127.0.0.1:${port}`;
const nextCliPath = path.resolve(process.cwd(), "node_modules", "next", "dist", "bin", "next");

/**
 * Fixture-only browser performance checks against a production Next build.
 * Public browse and customer bootstrap responses are fulfilled inside the
 * Playwright page; the app itself has no fixture-mode switch or test route.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "fixture-*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [["list"]],
  timeout: 90_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    serviceWorkers: "block",
    ...devices["Desktop Chrome"],
  },
  ...(process.env.KIAKIA_FIXTURE_SERVER_MANAGED === "1" ? {} : {
    webServer: {
      command: `"${process.execPath}" "${nextCliPath}" start --hostname 127.0.0.1 --port ${port}`,
      url: `${baseURL}/login`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: "pipe" as const,
      stderr: "pipe" as const,
      env: {
        NEXT_DIST_DIR: ".next-fixture-performance",
        NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "fixture-public-key",
        NEXT_PUBLIC_SITE_URL: baseURL,
        SUPABASE_SERVICE_ROLE_KEY: "fixture-service-role-key",
        MONNIFY_API_KEY: "fixture-api-key",
        MONNIFY_API_SECRET: "fixture-api-secret",
        MONNIFY_CONTRACT_CODE: "fixture-contract-code",
        MONNIFY_BASE_URL: "http://127.0.0.1:58321/api",
        MONNIFY_REDIRECT_BASE_URL: baseURL,
        MESSAGE_UNSUBSCRIBE_SECRET: "fixture-unsubscribe-secret",
        NEXT_PUBLIC_MAPBOX_TOKEN: "pk.fixture-only-dummy-token",
        NEXT_PUBLIC_VAPID_PUBLIC_KEY: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzxkZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
  }),
});
