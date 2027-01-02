#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

voice_dir="${LOTO_E2E_VOICE_DIR:?Set LOTO_E2E_VOICE_DIR to your authorized local voice-data directory}"
export LOTO_E2E_VOICE_DIR
LOTO_E2E_VOICE_DIR="$(cd "$voice_dir" && pwd -P)"

# Fail rather than silently reducing the numbered pool or triggering TTS fallback.
node <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const root = process.env.LOTO_E2E_VOICE_DIR;
function audio(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  return stat?.isFile() && stat.size > 0;
}
for (const file of ['maygira', 'hatnoitiep-0', 'hatnoitiep-1', 'hatnoitiep-2', 'hatnoitiep-3']) {
  if (!audio(path.join(root, `loto-voice-${file}.mp3`))) throw new Error(`Missing voice asset: ${file}`);
}
for (let number = 1; number <= 90; number++) {
  const dir = path.join(root, `loto-${number}`);
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() ||
      !fs.readdirSync(dir).some(f => !f.startsWith('.') && /\.(mp3|m4a|wav|ogg)$/i.test(f) && audio(path.join(dir, f)))) {
    throw new Error(`Missing playable loto-${number} asset`);
  }
}
NODE

random() { node -e 'console.log(require("node:crypto").randomBytes(Number(process.argv[1])).toString("hex"))' "$1"; }
export COMPOSE_PROJECT_NAME="loto-e2e-$(random 8)"
export LOTO_E2E_DB_TOKEN="$(random 32)"
export LOTO_E2E_CONSOLE_TOKEN="$(random 32)"
export LOTO_E2E_ADMIN_PASSWORD="$(random 32)"
export LOTO_E2E_ADMIN_SALT="$(random 16)"
export LOTO_E2E_ADMIN_HASH="$(node -e 'const {scryptSync}=require("node:crypto");console.log(scryptSync(process.env.LOTO_E2E_ADMIN_PASSWORD,process.env.LOTO_E2E_ADMIN_SALT,32).toString("hex"))')"

output="${LOTO_E2E_RESULTS_DIR:-$PWD/test-results/$COMPOSE_PROJECT_NAME}"
mkdir -p "$output"
runner="${COMPOSE_PROJECT_NAME}-runner"
compose() { docker compose --env-file /dev/null -f compose.e2e.yaml --project-name "$COMPOSE_PROJECT_NAME" --profile e2e "$@"; }
cleanup() {
  local result=$?
  trap - EXIT
  compose ps -a >"$output/compose-ps.txt" 2>&1 || true
  if (( result != 0 )); then
    compose logs --no-color >"$output/compose.log" 2>&1 || true
  fi
  docker cp "$runner:/e2e/test-results/." "$output/" 2>/dev/null || true
  if [[ "$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.project" }}' "$runner" 2>/dev/null || true)" == "$COMPOSE_PROJECT_NAME" ]] &&
      ! docker rm -f "$runner" >/dev/null; then
    echo "Could not remove the runner for $COMPOSE_PROJECT_NAME" >&2
    if (( result == 0 )); then result=1; fi
  fi
  if ! compose down --volumes --remove-orphans --rmi all; then
    echo "Cleanup failed for $COMPOSE_PROJECT_NAME" >&2
    if (( result == 0 )); then result=1; fi
  fi
  printf 'Compose E2E results: %s\n' "$output"
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

compose config --quiet
# All three app roles use the same build; do not build independent app images.
compose build db tts test-console runner
compose up -d --no-build --wait --wait-timeout 900 frontend test-console
compose run --no-deps --name "$runner" runner 2>&1 | tee "$output/runner.log"
docker cp "$runner:/e2e/test-results/compose-main-round.json" "$output/compose-main-round.json"
echo '▶️ [RUN] App: reconcile browser results with the split SQLite ledger'
if compose exec -T db node --experimental-sqlite -e "$(cat scripts/compose-e2e-ledger.js)" \
    <"$output/compose-main-round.json" | tee "$output/split-ledger.json"; then
  echo '✅ [PASS] App: split SQLite ledger reconciled'
else
  echo '❌ [FAIL] App: split SQLite ledger reconciliation' >&2
  exit 1
fi
