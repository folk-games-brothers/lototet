# Test Strategy and Local Test Commands

## Automated test suites

| Test type | GitHub Actions check | Local command | Scope |
|---|---|---|---|
| Unit | `Unit - Audio Engine` | `npm run test:unit:audio` | Audio engine behavior |
| Static frontend regression | `Static Frontend Regression - Contracts` | `npm run test:unit:frontend-regression` | Markup/script contracts and static regression assertions; no browser rendering |
| Server integration | `Integration - Socket.IO Server` | `npm run test:integration` | HTTP, Socket.IO authentication, game flow and persistence behavior |
| Concurrency | `Concurrency - Ticketing and Game State` | `npm run test:concurrency` | Concurrent ticket claims, locks, payouts and state consistency |
| Browser E2E | `E2E - Player to Admin to TV` | `npm run test:e2e` | Chromium flow with an isolated local server and temporary data |

`npm test` remains the local aggregate for the Node.js test files. GitHub Actions runs the test types as separate checks and publishes JUnit XML reports as 14-day artifacts; each job adds its counts, duration, Node.js version and commit SHA to the Actions summary.

## GitHub Actions behavior

- Unit and static regression tests run on pull requests targeting `master`.
- The unit workflow also supports `workflow_dispatch` with `all`, `audio-unit`, or `frontend-static-regression` selection.
- Server integration, concurrency, and browser E2E run as separate PR checks targeting `master`.
- Workflows use Node.js 22, read-only repository permissions, and do not require secrets.
- Load tests are intentionally excluded from GitHub Actions.

## Local load testing

Start the dashboard with `npm run test:ui`. It exposes only **Local Load Test**, caps the selectable load at 200 players, and creates a temporary local server with temporary data. It does not attach to an already-running game server.

The standalone `npm run load-test` command accepts `--players` and `--url`. Use it only against an isolated local test server; never target production or a shared environment. There are no agreed performance SLO thresholds yet, so load-test results are diagnostic rather than a merge gate.

## Repository settings still required

After the workflows have run at least once on GitHub, configure `master` branch protection/ruleset to require these checks:

- `Unit - Audio Engine`
- `Static Frontend Regression - Contracts`
- `Integration - Socket.IO Server`
- `Concurrency - Ticketing and Game State`
- `E2E - Player to Admin to TV`

Require pull requests and disallow direct pushes to `master`. These settings are repository-side and are not changed by committing workflow files.

## Coverage limitations

Passing these suites is evidence for the listed behaviors, not a numeric reliability guarantee or proof of complete application coverage. The current browser E2E suite covers a core player-to-admin-to-TV join flow; expand it with draw, ticket locking, payout, new-round, reconnect, and error-state scenarios before treating the app as broadly covered. Audio output/autoplay also needs manual checks on target devices.
