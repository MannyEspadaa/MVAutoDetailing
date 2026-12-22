import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const HTTPS_PORT = 3101; // TC-013 s2 server (tests/e2e/p10.spec.ts)

// Browser tests run against a production build with a fresh embedded database each run.
// Test hooks give clock control and mailbox / stored-state reads (test spec environment).
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1, // one server clock is shared, so tests run one at a time
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    // TC-079 (P10): the installed Google Chrome stable. Safari, Edge and Firefox aren't installed here.
    {
      name: "chrome-stable",
      testMatch: /p10-browsers\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], channel: "chrome", viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: [{
    command: `rm -rf .data/e2e && npx next build && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/sign-in`,
    timeout: 600_000, // a cold production build can exceed 5 min on a busy machine (review F-2)
    reuseExistingServer: false,
    env: {
      PGLITE_DIR: ".data/e2e",
      TEST_HOOKS: "1",
      COOKIE_SECURE: "0",
      JOB_WORKER: "0",
      PAYMENT_PROVIDER: "fake",
      APP_URL: `http://localhost:${PORT}`,
    },
  }, {
    // TC-013 s2 (P10): the same build as a production deployment behind one TLS-terminating proxy.
    // Started after the first server, so the build already exists.
    command: `rm -rf .data/e2e-https && npx next start -p ${HTTPS_PORT}`,
    port: HTTPS_PORT,
    timeout: 120_000,
    reuseExistingServer: false,
    env: {
      PGLITE_DIR: ".data/e2e-https",
      HTTPS_ONLY: "1",
      TRUSTED_PROXY_HOPS: "1",
      APP_URL: "https://shop.example.test",
      JOB_WORKER: "0",
    },
  }],
});
