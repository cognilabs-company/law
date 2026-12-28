import { defineConfig } from "@playwright/test";

// Browser tests of the main role flows against a mocked backend
// (tests/e2e/mock.ts): no request reaches the real API, so nothing is
// written and no money moves. Uses the system Chrome; no browser download.
const PORT = 3120;

// On GitHub the tests run three at a time, those of one file too, so the
// suite fits the job's 80 minutes. That needs the production build: `next
// dev` rewrites .next/dev/prerender-manifest.json on the first visit of each
// page without a lock, so two pages opened at once can leave it broken, and
// every page answers 500 from then on. Locally it stays `next dev` with one
// test at a time.
const CI = !!process.env.CI;

export default defineConfig({
  testDir: "tests/e2e",
  testIgnore: /[\\/](cancellation-flow|complaint-hold|contact-sla|design-audit-shots|escalation|hover-probe|experience|orders-answers-shots|permissions-shots|redesign-tour|resolution-choice|role-menus)\.spec\.ts$/,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: CI,
  workers: CI ? 3 : 1,
  // On GitHub Chrome sometimes stops drawing frames in one test and its first
  // click never lands. One more try in a fresh browser; the report lists such
  // a test as "flaky".
  retries: CI ? 1 : 0,
  // Stop before GitHub cancels the job at 80 minutes: a cancelled job prints
  // no failure details and uploads no report.
  globalTimeout: CI ? 75 * 60_000 : 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "test-results/e2e-report" }]],
  outputDir: "test-results/e2e",
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: "chrome",
    locale: "ru-RU",
    colorScheme: "dark",
    viewport: { width: 1360, height: 900 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: CI ? `node scripts/copy-pdfjs.mjs && npx next build && npx next start -p ${PORT}` : `npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/ru`,
    // A closed port instead of the real API: requests the mock cannot catch
    // (usage statistics sent while a page closes, direct sockets) fail here
    // instead of reaching production.
    env: {
      BACKEND_ORIGIN: "http://127.0.0.1:9",
      NEXT_PUBLIC_WS_ORIGIN: "ws://127.0.0.1:9",
      NEXT_PUBLIC_LIVEKIT_URL: "ws://127.0.0.1:9",
      // Lets phone.spec.ts put its stand-in for LiveKit into the CI build.
      NEXT_PUBLIC_E2E: "1",
      // The build skips the type check: CI runs it in its own job.
      LEXGO_FAST_BUILD: "1",
    },
    reuseExistingServer: true,
    timeout: CI ? 15 * 60_000 : 180_000,
  },
});
