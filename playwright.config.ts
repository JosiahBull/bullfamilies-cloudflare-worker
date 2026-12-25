import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './test/e2e',
  forbidOnly: true,
  // The Linux runner has one virtual audio sink shared by all three engines.
  workers: process.env.CI ? 1 : 2,
  testMatch: ['connect.spec.ts', 'run.spec.ts', 'pair.spec.ts'],
  projects: [
    { name: 'runtime', testMatch: 'runtime.spec.ts' },
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  use: { serviceWorkers: 'block' },
  webServer: [
    {
      command: 'wrangler dev --local --ip 127.0.0.1 --port 8793 --inspector-port 0',
      port: 8793,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command:
        'wrangler dev --local --ip 127.0.0.1 --port 8796 --inspector-port 0 --local-upstream run.bullfamilies.com --upstream-protocol https --persist-to .wrangler/pair-test',
      port: 8796,
      reuseExistingServer: false,
      timeout: 60000,
    },
  ],
});
