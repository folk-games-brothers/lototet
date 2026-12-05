const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [reportName, ...testFiles] = process.argv.slice(2);
if (!reportName || testFiles.length === 0 || path.basename(reportName) !== reportName) {
  throw new Error('Usage: node run-node-tests.js <report-name.xml> <test-file> [...]');
}

const reportDirectory = path.resolve(process.cwd(), 'test-results');
fs.mkdirSync(reportDirectory, { recursive: true });
const reportPath = path.join(reportDirectory, reportName);
const result = spawnSync(process.execPath, [
  '--test',
  '--test-reporter=spec',
  '--test-reporter-destination=stdout',
  '--test-reporter=junit',
  `--test-reporter-destination=${reportPath}`,
  ...testFiles.map((file) => path.resolve(process.cwd(), file)),
], { stdio: 'inherit' });

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
