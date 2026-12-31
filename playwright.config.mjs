import {defineConfig} from '@playwright/test'

const baseURL = process.env.STUDIO_URL ?? 'https://studio.localhost:8443'

// Runs against the local server (tests/support/start.sh) or, with API_URL and
// STUDIO_URL set, a deployed one.
export default defineConfig({
  testDir: 'tests/browser',
  timeout: 120_000,
  expect: {timeout: 20_000},
  workers: 1,
  // Only scripts/newest.mjs asks for a second try: nobody watches it.
  retries: Number(process.env.RETRIES ?? 0),
  reporter: [['list'], ['json', {outputFile: 'test-results/browser.json'}]],
  globalSetup: './tests/browser/setup.mjs',
  use: {
    baseURL,
    ignoreHTTPSErrors: true,
    viewport: {width: 1300, height: 900},
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
})
