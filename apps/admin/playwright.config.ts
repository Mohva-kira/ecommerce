import { defineConfig, devices } from '@playwright/test';

/**
 * The two journeys that must never silently break: KYC review (a presigned
 * document view is audited server-side, so the UI must fetch one per view) and
 * DLQ replay (a replay re-validates the transaction's current FSM state).
 *
 * Both specs run against a mocked `/admin/v1/*` surface via Playwright routing,
 * so they pass with no server running — the server agent is building the real
 * endpoints concurrently.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:5174',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run build && npm run preview -- --port 5174 --strictPort',
    url: 'http://127.0.0.1:5174',
    reuseExistingServer: !process.env['CI'],
    timeout: 180_000,
  },
});
