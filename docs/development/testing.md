> **Overview:** [Project README](../../README.md)<br>
> **Pages:** [Docs index](../README.md) · [Architecture](../architecture/overview.md) · [Checklist](../operations/implementation-checklist.md) · [Local cluster](../operations/local-cluster.md) · [Testing](testing.md) · [Contributing](contributing.md) · [Voice pipeline](../audio/voice-pipeline.md) · [Roadmap](../product/roadmap.md)

# Test Strategy and Local Test Commands

## Automated suites

| Classification | GitHub Actions check | Local command | Scope |
|---|---|---|---|
| Unit | `UT - Ticketing` | `npm run test:unit:ticketing` | Ticket grid and ticketing rules |
| Unit | `UT - Game Draw` | `npm run test:unit:game-draw` | Draw timing rules |
| Unit | `UT - Wallet and Prize` | `npm run test:unit:wallet-prize` | Prize pool, payout, and debt offsets |
| Unit | `UT - Admin Authentication` | `npm run test:unit:admin-auth` | Password verification |
| Unit | `UT - TV Audio` | `npm run test:unit:tv-audio` | Audio engine behavior |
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

`npm run test:ui` starts the authenticated local Test Console on port 3002
(set a private `CONSOLE_TOKEN` first). It supports an isolated real-time TV
session or a fast smoke run with a maximum of 50 players. Each run creates its
own temporary SQLite database and child app; do not point it at a shared game.
All modes cycle through 1, 2, 3 and 4 tickets per player and report
`playersByTicketCount`. Use at least four players to exercise every count.
Real-Time prepares five players one at a time, the next six in pairs, and
remaining players in groups of up to three. Each step still waits for its
own Socket.IO acknowledgement and keeps the human-like delay; the next batch
does not start until every player in the prior batch has locked their tickets.
Run `BATCH_CHECK=1 node backend/test/sandbox-browser.js` to verify all 11
batches for 20 players, 50 locked tickets and two completed TV draws in a
disposable local Console. This check stops the run after those draws; use
`FULL_ROUND=1` for settlement and payout acceptance instead.
**Real-Time + Voice** uses the same BotSing draw path as the main game:
the isolated backend selects a number, the shared TV lands a `?` ball by
the end of the intro, then plays its `loto-N` clip. The TV sends the result
and landing confirmation at reveal, after the ball is already in the tray.
If there is no playable number clip, the same TV path falls back to VieNeu.
The runner verifies that the planned number, result and landing agree and
that the configured timing is respected. Auto BotSing opens with
`loto-voice-hatnoitiep-0.mp3`, then `loto-voice-hatnoitiep-1.mp3`, then
`loto-voice-maygira.mp3`, exactly once each in that order. Between numbers, it plays
`maygira` one to three times, except after every fourth number (4, 8,
12, …), when it picks one of `hatnoitiep-2` and `hatnoitiep-3`. If both
milestone recordings are unavailable, it falls back to `maygira`.
The cage and last-number display start moving during the continuation,
and the TV can transport the reserved next ball as `?` before the number
song starts. There is no fixed pause or duplicate intro in BotSing.
The backend has a bounded timeout.
Plain Real-Time keeps ordinary physics and its configured pause after landing.
TV background music is lobby-only and stops at the first roll.
Click once inside the session TV to unlock audio. For scripted arrivals,
the Console replaces idle rambling with grouped lobby greetings, which
stop at the first roll. Captions and mouth animation follow actual
playback and clear after end, interruption or failure.
The browser greeting fixture checks both 2→3 and 3→2 arrivals while the
first greeting is still playing. The regular Console BotSing button also
runs a real arrival check with at least four players: the first two join,
then two or three more join as soon as the TV starts the first greeting.
It verifies both greetings finished in order before ticket preparation.
The ticket batches and counts are unchanged; only the first arrivals are
pre-joined. Console browser checks read and stop only their own run ID.

The main TV and **Open session TV** serve the same TV HTML, CSS and
JavaScript from the shared frontend build stage. Only the connection bootstrap
differs: the Console points the TV at its authenticated, isolated run. The
cluster browser check compares the served TV assets byte for byte and
checks that the planned clip starts before the matching landing.
The voice button is enabled when the Console has a local voice directory
and a permitted TTS URL; plain Real-Time and Quick Smoke use neither.
For a local Voice check with a test TTS server and at least two numbered
audio fixtures, add `VOICE_CHECK_FALLBACK=1` to inject a missing recording
and verify that the same BotSing draw uses speech instead. This failure
injection is disabled for cluster checks.
`VOICE_CHECK_MILESTONE=1` also checks the fourth-draw handoff in a local
Voice fixture with at least five numbered recordings and the root playlist.
For the Kubernetes acceptance workflow, follow the [local cluster runbook](../operations/local-cluster.md) and use the
guarded verification scripts, never the original `k3d-loto` cluster.

The standalone `npm run load-test -- 20` command starts an isolated loopback
server and temporary SQLite itself; it does not accept an external URL.

## Branch protection rollout

The CI workflow changes do not update repository branch protection. After the renamed checks have reported on PR #14, update `master` required checks to:

- `UT - Ticketing`
- `UT - Game Draw`
- `UT - Wallet and Prize`
- `UT - Admin Authentication`
- `UT - TV Audio`
- `Integration - Socket.IO Server`
- `Concurrency - Ticketing and Game State`
- `Regression - Frontend Contracts`
- `E2E - Admin Player TV Happy Path`
- `Load Smoke - Maximum 50 Clients`

Preserve the existing required repository checks, require PRs, and continue disallowing direct pushes to `master`. Coordinate the replacement before removing old check names to avoid a temporarily unmergeable PR.

## Coverage limitations

Passing these suites demonstrates only the listed behaviors, not complete application coverage or a numeric reliability guarantee. Browser media start and local voice-asset delivery are covered by the isolated TV check; audible output/autoplay still needs a human check on the target room's display and speakers.

## Standalone Compose E2E

`compose.e2e.yaml` is separate from the normal local `compose.yaml`. It uses
the split app image and entrypoints (`frontend`, `backend`, SQLite `db`), the
real VieNeu container, the authenticated Test Console, and a version-matched
Playwright Chromium container. There is no published port or connection to
k3d. Every invocation creates a distinct Compose project and private data
volumes. The test runner cannot reach the DB network; the outer harness
verifies the split ledger read-only after the browser completes.

```bash
LOTO_E2E_VOICE_DIR="$PWD/voice-data" bash scripts/compose-e2e.sh
```

Use a Docker host with sufficient spare RAM and disk for VieNeu, Chromium,
and their images. `LOTO_E2E_VOICE_DIR` must point to a **local, authorized**
read-only library with `loto-1/` through `loto-90/`, the four root
`loto-voice-hatnoitiep-{0,1,2,3}.mp3` clips, and
`loto-voice-maygira.mp3` (also the local voice reference). The harness fails
if these are incomplete. Only TTS needs external network access for model
dependencies; the harness does not download music or put the voice library in a
Docker build or a CI artifact. A cold model start can take several
minutes. Do not run the full stack next to a live game on a constrained host.

The runner executes the two real rounds sequentially: the Console BotSing
game first, then the main split app. Both use the genuine application backend
and browser audio, twenty players and fifty locked tickets across the four
ticket counts. Neither shortens timers, forces draw numbers, uses a
synthetic audio fixture, or stops after an initial sample of draws.
`LOTO_E2E_RESULTS_DIR` can override the report directory; by default it is
`test-results/<compose-project>/`. The harness collects structured results
and failure logs, then removes only its own containers, networks, and
volumes. Playwright audio checks prove browser playback, not speaker quality.

[`CI-E2E`](../../.github/workflows/ci-e2e-tests.yml) runs the full stack
weekly on `master` at **05:00 Saturday in Asia/Ho_Chi_Minh** (22:00 Friday
UTC) with the run name **Nightly master**. Manual runs are named
**Dispatch \<target-branch\>**. Non-PR runs report in GitHub Actions only.
For same-repository PRs targeting `master`, the workflow publishes one optional
**E2E - Full Stack** check per PR head commit. The check is **Skipped**
until manually run for that branch and is updated in place with the result and a
link to the run. A new commit starts with a new check; a result from an older
commit does not overwrite it. The check is not required for merging.
Frontend regression and Load Smoke remain separate workflows;
the browser quick suite is still available locally with `npm run test:e2e`.

After this workflow is on `master`, choose **Actions → CI-E2E → Run workflow**,
select **`master`** in GitHub's workflow branch selector, and enter
**Target Branch** (defaults to `master`). The target must exist in this
repository; a branch does not need an open PR. If the resolved commit is
the head of an open PR to `master`, the manual run updates its optional check.
The reporting jobs run trusted workflow code without checking out the PR.
The Ubuntu test job checks out the resolved commit with read-only permissions
and uses its authorized `voice-data/` directly, not GitHub Raw URLs.
Missing required media fails the preflight before building or starting services.
GitHub shows runner setup, project preparation, topology/build checks,
browser discovery, readiness, each full round, ledger reconciliation,
report collection and cleanup as separate steps. Build/readiness details are
collapsed into log groups; progress and failures remain visible. All steps
share one isolated Compose project, and the workflow uploads only structured
results.
Look for `[RUN]`, `[PASS]`, `[FAIL]` and `[PROGRESS]` in the job log for
individual browser checks, Console milestones and the draw count.

Kubernetes readiness behavior, NetworkPolicy, PVC mounting, and Helm rollout
are still verified separately on `loto-verify`.
