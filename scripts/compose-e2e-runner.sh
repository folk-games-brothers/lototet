#!/usr/bin/env bash
set -euo pipefail
[[ "${LOTO_COMPOSE_E2E:-}" == 1 ]] || exit 1
mkdir -p test-results
case "${1:-}" in
  both|'')
    VOICE_CHECK=1 node backend/test/sandbox-browser.js
    ./node_modules/.bin/playwright test --config playwright.compose.config.js
    ;;
  console) VOICE_CHECK=1 node backend/test/sandbox-browser.js ;;
  app) ./node_modules/.bin/playwright test --config playwright.compose.config.js ;;
  *) echo 'Expected a Compose E2E round: console or app' >&2; exit 2 ;;
esac
