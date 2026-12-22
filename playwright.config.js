// @ts-check
const fs = require('fs');
const { defineConfig, devices } = require('@playwright/test');

/**
 * Sandboxed CI containers pre-install ONE Chromium under
 * `PLAYWRIGHT_BROWSERS_PATH` and forbid `playwright install`. Its build number
 * does not have to match the pinned `@playwright/test`, and when it doesn't,
 * Playwright's own resolution looks for a revision that was never downloaded
 * and every test fails before it navigates.
 *
 * Pointing at the binary that is actually present — only when it is present —
 * fixes that without changing a thing on a normal machine, where the check is
 * false and Playwright resolves the browser itself exactly as before.
 */
const SANDBOX_CHROMIUM = '/opt/pw-browsers/chromium';
const chromiumLaunchOptions = fs.existsSync(SANDBOX_CHROMIUM)
  ? { executablePath: SANDBOX_CHROMIUM, args: ['--no-sandbox'] }
  : {};

/**
 * @see https://playwright.dev/docs/test-configuration
 */
module.exports = defineConfig({
  testDir: './tests',
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Opt out of parallel tests on CI. */
  workers: process.env.CI ? 1 : undefined,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: 'html',
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: 'http://localhost:3000',

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry',
    
    /* Take screenshot on failure */
    screenshot: 'only-on-failure',
    
    /* Record video on failure */
    video: 'retain-on-failure',
    
    /* Global timeout for each test */
    actionTimeout: 15000,
    
    /* Timeout for each assertion */
    expect: {
      timeout: 5000,
    },
  },

  /* Configure projects for major browsers */
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], launchOptions: chromiumLaunchOptions },
    },

    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
    },

    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },

    /* Test against mobile viewports. */
    // {
    //   name: 'Mobile Chrome',
    //   use: { ...devices['Pixel 5'] },
    // },
    // {
    //   name: 'Mobile Safari',
    //   use: { ...devices['iPhone 12'] },
    // },

    /* Test against branded browsers. */
    // {
    //   name: 'Microsoft Edge',
    //   use: { ...devices['Desktop Edge'], channel: 'msedge' },
    // },
    // {
    //   name: 'Google Chrome',
    //   use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    // },
  ],

  /**
   * Start the app if it is not already up.
   *
   * Every spec navigates to localhost:3000, and with this block commented out
   * the whole suite failed with a bare ERR_CONNECTION_REFUSED whenever the
   * dev server was not started by hand first — the single most common way to
   * lose a test run. `reuseExistingServer` keeps an already-running
   * `npm run dev:mock` (and its warm Turbopack cache) instead of fighting it for
   * the port.
   *
   * The database still has to exist: run `scripts/setup-local-stack.sh` once
   * per container. Playwright cannot usefully start Postgres per test run.
   */
  webServer: {
    command: 'npm run dev:mock',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 120 * 1000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});