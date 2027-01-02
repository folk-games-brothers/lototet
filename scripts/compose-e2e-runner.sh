#!/usr/bin/env bash
set -euo pipefail
[[ "${LOTO_COMPOSE_E2E:-}" == 1 ]] || exit 1
mkdir -p test-results
# Sequential full rounds: never share the browser/TTS load between scenarios.
./node_modules/.bin/playwright test --config playwright.compose.config.js
VOICE_CHECK=1 node backend/test/sandbox-browser.js
