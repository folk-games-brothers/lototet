const { defineConfig } = require('@playwright/test');

if (process.env.LOTO_COMPOSE_E2E !== '1' || !process.env.LOTO_E2E_ADMIN_PASSWORD) {
  throw new Error('Start the isolated stack with scripts/compose-e2e.sh');
}

module.exports = defineConfig({
  testDir: './e2e-compose',
  timeout: 65 * 60 * 1000,
  workers: 1,
  retries: 0,
  reporter: [
    ['list'],
    ['./e2e-compose/checkpoint-reporter.js'],
    ['junit', { outputFile: 'test-results/compose-main.xml' }],
  ],
  use: { baseURL: 'http://frontend:3000', browserName: 'chromium', headless: true, trace: 'off', video: 'off' },
});
