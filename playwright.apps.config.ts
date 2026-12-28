import { defineConfig } from "@playwright/test";

// Browser tests of one section's own project (apps/<name>), built and started
// alone, against the same mocked backend as tests/e2e:
//   APP=crm npm run e2e:app
const APP = process.env.APP ?? "";
if (!/^(?:admin|crm|hrm|marketing|pro)$/.test(APP)) throw new Error("APP=admin|crm|hrm|marketing|pro");
const PORT = 3130;

export default defineConfig({
  testDir: "tests/apps",
  timeout: 60_000,
  expect: { timeout: 20_000 },
  retries: process.env.CI ? 1 : 0,
  workers: 2,
  fullyParallel: true,
  reporter: [["list"]],
  outputDir: "test-results/apps",
  use: { baseURL: `http://localhost:${PORT}`, channel: "chrome", locale: "uz-UZ", colorScheme: "light", viewport: { width: 1360, height: 900 }, trace: "retain-on-failure" },
  webServer: {
    command: `npm --prefix apps/${APP} run build && cd apps/${APP} && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/uz/login`,
    env: {
      BACKEND_ORIGIN: "http://127.0.0.1:9",
      NEXT_PUBLIC_WS_ORIGIN: "ws://127.0.0.1:9",
      NEXT_PUBLIC_LIVEKIT_URL: "ws://127.0.0.1:9",
      NEXT_PUBLIC_E2E: "1",
      // Domains that do not exist: the marketing one is "not bought yet".
      NEXT_PUBLIC_SITE_URL: "https://main.test",
      NEXT_PUBLIC_SPACE_HOSTS: "admin=admin.test,legal=admin.test,developer=admin.test,crm=crm.test,hrm=hrm.test,pro=pro.test",
    },
    reuseExistingServer: !process.env.CI,
    timeout: 15 * 60_000,
  },
});
