import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:3100";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  retries: 0,
  reporter: "list",
  timeout: 60_000,
  expect: { timeout: 25_000 },
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command:
      "npm run db:seed && npm run e2e:prepare && npm run dev -- --hostname 127.0.0.1 --port 3100",
    url: `${baseURL}/login`,
    env: {
      DATABASE_URL: ".data/e2e-pg",
      NEXT_DIST_DIR: ".next-e2e",
      NODE_ENV: "development",
    },
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
