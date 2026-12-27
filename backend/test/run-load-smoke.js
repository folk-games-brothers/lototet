const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

function freePort() {
  return new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const { port } = listener.address();
      listener.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function waitForServer(url, serverProcess) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (serverProcess.exitCode !== null) throw new Error('Isolated load-test server exited during startup');
    try {
      const response = await fetch(`${url}/api/state`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Isolated load-test server did not become ready');
}

async function main() {
  const requested = Number(process.argv[2] || process.env.LOAD_TEST_PLAYERS || 50);
  if (!Number.isInteger(requested) || requested < 1 || requested > 50) {
    throw new Error('CI load smoke accepts 1–50 virtual players only.');
  }

  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const salt = 'loto-ci-load-smoke-salt';
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loto-ci-load-smoke-'));
  const serverProcess = spawn(process.execPath, ['--experimental-sqlite', 'server.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      ADMIN_PASSWORD_SALT: salt,
      ADMIN_PASSWORD_HASH: crypto.scryptSync('test123', salt, 32).toString('hex'),
    },
    stdio: 'inherit',
  });
  let loadProcess;

  try {
    await waitForServer(url, serverProcess);
    loadProcess = spawn(process.execPath, [
      '--experimental-sqlite',
      path.join(__dirname, 'load-test.js'),
      '--players', String(requested),
      '--url', url,
      '--password', 'test123',
    ], {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env, DATA_DIR: dataDir },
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
      await new Promise((resolve) => serverProcess.once('close', resolve));
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
