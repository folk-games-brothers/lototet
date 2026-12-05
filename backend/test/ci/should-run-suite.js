const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');

const eventName = process.env.GITHUB_EVENT_NAME || '';
const baseRef = process.env.GITHUB_BASE_REF || '';
const filters = (process.env.TEST_PATH_FILTERS || '')
  .split(/\r?\n/)
  .map((filter) => filter.trim())
  .filter(Boolean)
  .map((filter) => `:(glob)${filter}`);

let shouldRun = eventName !== 'pull_request';
if (!shouldRun && baseRef && filters.length > 0) {
  execFileSync('git', ['fetch', '--no-tags', 'origin', baseRef], { stdio: 'inherit' });
  const result = spawnSync('git', ['diff', '--quiet', `FETCH_HEAD...HEAD`, '--', ...filters], {
    stdio: 'ignore',
  });
  if (result.error) throw result.error;
  if (result.status === 1) shouldRun = true;
  else if (result.status !== 0) throw new Error(`git diff failed with exit code ${result.status}`);
}

console.log(shouldRun ? 'Relevant changes found; run this suite.' : 'No relevant changes; skip this suite.');
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${shouldRun}\n`);
}
