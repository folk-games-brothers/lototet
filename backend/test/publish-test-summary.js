const fs = require('node:fs');
const path = require('node:path');

const [title, reportPath] = process.argv.slice(2);
if (!title || !reportPath) {
  throw new Error('Usage: node publish-test-summary.js <title> <junit-report>');
}

const summaryPath = process.env.GITHUB_STEP_SUMMARY;
if (!summaryPath) {
  console.error('GITHUB_STEP_SUMMARY is not set; skipping Actions summary.');
  process.exit(0);
}

let tests = 0;
let failures = 0;
let skipped = 0;
let durationSeconds = 0;
if (fs.existsSync(reportPath)) {
  const xml = fs.readFileSync(reportPath, 'utf8');
  const cases = xml.match(/<testcase\b[^>]*\/>|<testcase\b[^>]*>[\s\S]*?<\/testcase>/g) || [];
  tests = cases.length;
  for (const testCase of cases) {
    if (/<(?:failure|error)\b/.test(testCase)) failures++;
    if (/<skipped\b/.test(testCase)) skipped++;
    const seconds = testCase.match(/\btime="([\d.]+)"/);
    if (seconds) durationSeconds += Number(seconds[1]);
  }
}

const passed = Math.max(0, tests - failures - skipped);
const resultStatus = process.env.SUITE_SKIPPED === 'true'
  ? 'skipped (no matching changes)'
  : process.env.JOB_STATUS || 'unknown';
const lines = [
  `## ${title}`,
  '',
  '| Result | Tests | Passed | Failed | Skipped | Duration |',
  '|---|---:|---:|---:|---:|---:|',
  `| ${resultStatus} | ${tests} | ${passed} | ${failures} | ${skipped} | ${durationSeconds.toFixed(2)}s |`,
  '',
  `- Node.js: \`${process.version}\``,
  `- Commit: \`${process.env.GITHUB_SHA || 'local'}\``,
  `- JUnit report: \`${path.basename(reportPath)}\``,
  '',
].join('\n');
fs.appendFileSync(summaryPath, lines);
