const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fork, spawn } = require('node:child_process');
const { once } = require('node:events');

async function main() {
  const requested = Number(process.argv[2] || process.env.LOAD_TEST_PLAYERS || 50);
  if (!Number.isInteger(requested) || requested < 1 || requested > 50) {
    throw new Error('CI load smoke accepts 1–50 virtual players only.');
  }

  const password = crypto.randomBytes(32).toString('hex');
  const salt = crypto.randomBytes(16).toString('hex');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loto-ci-load-smoke-'));
  // Never inherit a remote DB URL, a persisted DB path, or the main app's port.
  const isolatedEnv = {
    TMPDIR: os.tmpdir(), TEMP: os.tmpdir(), DATA_DIR: dataDir, DB_PATH: path.join(dataDir, 'loto.db'),
    VOICE_DATA_DIR: path.join(dataDir, 'voice-data'),
  };
  const serverProcess = fork(path.join(__dirname, 'sandbox-app.js'), [], {
    execArgv: ['--experimental-sqlite'],
    env: {
      ...isolatedEnv,
      ADMIN_PASSWORD_SALT: salt,
      ADMIN_PASSWORD_HASH: crypto.scryptSync(password, salt, 32).toString('hex'),
    },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  const closed = once(serverProcess, 'close');
  let loadProcess;

  try {
    const ready = new AbortController();
    let port;
    try {
      [{ port }] = await Promise.race([
        once(serverProcess, 'message', { signal: AbortSignal.any([ready.signal, AbortSignal.timeout(10000)]) }),
        closed.then(() => { throw new Error('Isolated load-test server exited during startup'); }),
      ]);
    } finally {
      ready.abort();
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid isolated port');
    loadProcess = spawn(process.execPath, [
      '--experimental-sqlite',
      path.join(__dirname, 'load-test.js'),
      '--players', String(requested),
      '--url', `http://127.0.0.1:${port}`,
    ], {
      cwd: path.resolve(__dirname, '..'),
      env: { ...isolatedEnv, SANDBOX_PASSWORD: password },
      stdio: 'inherit',
    });
    const result = await new Promise((resolve, reject) => {
      loadProcess.once('error', reject);
      loadProcess.once('close', (code, signal) => resolve({ code, signal }));
    });
    if (result.code !== 0) {
      throw new Error(`Load smoke failed (${result.signal || `exit ${result.code}`}).`);
    }
  } finally {
    if (loadProcess && loadProcess.exitCode === null) loadProcess.kill('SIGTERM');
    if (serverProcess.exitCode === null) {
      serverProcess.kill('SIGTERM');
      await closed;
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
