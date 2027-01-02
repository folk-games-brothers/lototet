#!/usr/bin/env bash
set -euo pipefail
[[ "${LOTO_COMPOSE_E2E:-}" == 1 ]] || exit 1
mkdir -p test-results
# Run the Console first so greeting synthesis failures surface before the long main round.
echo '▶️ [RUN] Compose E2E 1/2: Test Console full BotSing round'
VOICE_CHECK=1 node backend/test/sandbox-browser.js
echo '▶️ [RUN] Compose E2E 2/2: main split-app full BotSing round'
./node_modules/.bin/playwright test --config playwright.compose.config.js
