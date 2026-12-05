# Test Strategy and Local Test Commands

## Automated suites

| Classification | GitHub Actions check | Local command | Scope |
|---|---|---|---|
| Unit | `Unit - Ticketing` | `npm run test:unit:ticketing` | Ticket grid and ticketing rules |
| Unit | `Unit - Game Draw` | `npm run test:unit:game-draw` | Draw timing rules |
| Unit | `Unit - Wallet and Prize` | `npm run test:unit:wallet-prize` | Prize pool, payout, and debt offsets |
| Unit | `Unit - Admin Authentication` | `npm run test:unit:admin-auth` | Password verification |
| Unit | `Unit - TV Audio` | `npm run test:unit:tv-audio` | Audio engine behavior |
| Integration | `Integration - Socket.IO Server` | `npm run test:integration` | HTTP, Socket.IO authentication, game flow, and persistence |
| Concurrency | `Concurrency - Ticketing and Game State` | `npm run test:concurrency` | Concurrent ticket claims, locks, payouts, and state consistency |
| Regression | `Regression - Frontend Contracts` | `npm run test:unit:frontend-regression` | Static frontend contracts and cross-business compatibility |
| Browser E2E | `E2E - Admin Player TV Happy Path` | `npm run test:e2e` | Admin, player, TV, ticket locking, KINH, and reward payout |
| Load smoke | `Load Smoke - Maximum 50 Clients` | `node backend/test/run-load-smoke.js 50` | Isolated virtual-player flow; hard capped at 50 clients |

`npm test` runs the Node.js test files locally. CI keeps these classifications separate and emits JUnit reports and workflow summaries. All checks use GitHub-hosted Ubuntu runners, Node.js 22, read-only repository permissions, and no repository secrets.

## Pull request scope and manual runs

- PR workflows target `master`; none run automatically after merge.
- Business unit suites are independently checked and run only when their business source, tests, shared dependencies, or test scripts change.
- Integration, concurrency, regression, browser E2E, and load smoke are separate checks and use path-scoped PR execution.
- `workflow_dispatch` runs each selected workflow independently. Unit and non-load suites run the complete selected suite when manually dispatched.
- The manual load-smoke input is bounded to 1–50 clients. The launcher runs a temporary isolated backend with temporary data; it never targets a shared or production server.
- Hosted-runner load latency is diagnostic, not a performance gate until a baseline and SLO are defined.
- The E2E uses a deterministic test fixture through the test-only server launcher, not a production test-control endpoint.

## Local load testing

`npm run test:ui` exposes the local load-test dashboard, which may allow up to 2,000 simulated players. This is a local-only tool; run it only against its isolated temporary server. The separate CI launcher enforces its own 50-client limit.

The standalone `npm run load-test` command accepts `--players` and `--url`. Use it only against an isolated local test server; never point it at production or a shared environment.

## Branch protection rollout

The CI workflow changes do not update repository branch protection. After the renamed checks have reported on PR #14, update `master` required checks to:

- `Unit - Ticketing`
- `Unit - Game Draw`
- `Unit - Wallet and Prize`
- `Unit - Admin Authentication`
- `Unit - TV Audio`
- `Integration - Socket.IO Server`
- `Concurrency - Ticketing and Game State`
- `Regression - Frontend Contracts`
- `E2E - Admin Player TV Happy Path`
- `Load Smoke - Maximum 50 Clients`

Preserve the existing required repository checks, require PRs, and continue disallowing direct pushes to `master`. Coordinate the replacement before removing old check names to avoid a temporarily unmergeable PR.

## Coverage limitations

Passing these suites demonstrates only the listed behaviors, not complete application coverage or a numeric reliability guarantee. Audio output/autoplay still requires checks on target devices.
