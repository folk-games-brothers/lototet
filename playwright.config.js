const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { defineConfig } = require('@playwright/test');

const password = 'e2e-only-password';
const salt = 'loto-e2e-test-salt';
const dataDir = path.join(os.tmpdir(), `loto-tet-playwright-${process.pid}`);
process.on('exit', () => fs.rmSync(dataDir, { recursive: true, force: true }));

module.exports = defineConfig({
  testDir: './e2e',
  reporter: [['list'], ['junit', { outputFile: 'test-results/e2e-results.xml' }]],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium',
    headless: true,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm start',
    url: 'http://127.0.0.1:4173/api/state',
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      PORT: '4173',
      DATA_DIR: dataDir,
      ADMIN_PASSWORD_SALT: salt,
      ADMIN_PASSWORD_HASH: crypto.scryptSync(password, salt, 32).toString('hex'),
      LOTO_TEST_SEED: 'pr-14-e2e-v1',
    },
  },
});
