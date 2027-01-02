#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

run_check() {
  local title=$1 group='' started=$SECONDS code
  shift
  if [[ ${1:-} == --group ]]; then
    shift
    if [[ ${GITHUB_ACTIONS:-} == true ]]; then group=true; fi
  fi
  printf '▶️ [RUN] %s\n' "$title"
  if [[ -n $group ]]; then printf '::group::%s\n' "$title"; fi
  if "$@"; then code=0; else code=$?; fi
  if [[ -n $group ]]; then printf '::endgroup::\n'; fi
  if (( code == 0 )); then
    printf '✅ [PASS] %s (%ss)\n' "$title" "$((SECONDS - started))"
  else
    printf '❌ [FAIL] %s (exit %s, %ss)\n' "$title" "$code" "$((SECONDS - started))" >&2
  fi
  return "$code"
}

# Fail rather than silently reducing the numbered pool or triggering TTS fallback.
preflight_voice() {
  local voice_dir=${LOTO_E2E_VOICE_DIR:-}
  if [[ ! -d $voice_dir ]]; then
    echo 'Set LOTO_E2E_VOICE_DIR to an existing authorized voice library.' >&2
    return 1
  fi
  LOTO_E2E_VOICE_DIR="$(cd "$voice_dir" && pwd -P)" || return
  export LOTO_E2E_VOICE_DIR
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
}

random() { node -e 'console.log(require("node:crypto").randomBytes(Number(process.argv[1])).toString("hex"))' "$1"; }
initialize() {
  local suffix
  suffix="$(random 8)" || return
  COMPOSE_PROJECT_NAME="loto-e2e-$suffix"
  LOTO_E2E_DB_TOKEN="$(random 32)" || return
  LOTO_E2E_CONSOLE_TOKEN="$(random 32)" || return
  LOTO_E2E_ADMIN_PASSWORD="$(random 32)" || return
  LOTO_E2E_ADMIN_SALT="$(random 16)" || return
  export COMPOSE_PROJECT_NAME LOTO_E2E_DB_TOKEN LOTO_E2E_CONSOLE_TOKEN LOTO_E2E_ADMIN_PASSWORD LOTO_E2E_ADMIN_SALT
  LOTO_E2E_ADMIN_HASH="$(node -e 'const {scryptSync}=require("node:crypto");console.log(scryptSync(process.env.LOTO_E2E_ADMIN_PASSWORD,process.env.LOTO_E2E_ADMIN_SALT,32).toString("hex"))')" || return
  export LOTO_E2E_ADMIN_HASH
}

init_output() {
  output="${LOTO_E2E_RESULTS_DIR:-$PWD/test-results/$COMPOSE_PROJECT_NAME}"
  mkdir -p "$output"
}

compose() { docker compose --env-file /dev/null -f compose.e2e.yaml --project-name "$COMPOSE_PROJECT_NAME" --profile e2e "$@"; }
check_topology() {
  compose config --format json | node -e '
    const assert = require("node:assert/strict");
    const { services, networks } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    assert.deepEqual(Object.keys(services).sort(), ["backend", "db", "db-permissions", "frontend", "runner", "test-console", "tts"]);
    assert.ok(Object.values(services).every(service => !service.ports?.length), "No service may publish a host port");
    assert.ok(networks.application.internal && networks.database.internal, "Application and data networks must be internal");
    assert.deepEqual(Object.keys(services.runner.networks), ["application"], "Browser runner must stay off the DB network");
    assert.ok(services.backend.environment.DB_SERVICE_URL === "http://db:8080", "Backend must use its isolated DB service");
  '
}

build_images() {
  run_check 'Validate the isolated Compose topology' check_topology
  # The DB, backend and frontend share the same runtime image.
  run_check 'Build app, Test Console, VieNeu and Chromium images' --group compose build db tts test-console runner
}

discover_browser_checks() {
  local image
  image="$(compose config --images runner)" || return
  [[ "$image" == "$COMPOSE_PROJECT_NAME-runner" || "$image" == "$COMPOSE_PROJECT_NAME-runner:latest" ]] ||
    { echo 'Unexpected browser runner image from the isolated project.' >&2; return 1; }
  docker run --rm --network none \
    -e LOTO_COMPOSE_E2E=1 -e LOTO_E2E_ADMIN_PASSWORD=discovery-only \
    --entrypoint bash "$image" -euc '
      ./node_modules/.bin/playwright test --config playwright.compose.config.js --list
      node --check backend/test/sandbox-browser.js
    '
}

start_stack() {
  run_check 'Start services and wait for health checks' --group \
    compose up -d --no-build --wait --wait-timeout 900 frontend test-console
}

runner_name() { printf '%s-%s-browser' "$COMPOSE_PROJECT_NAME" "$1"; }
owns_runner() {
  [[ "$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.project" }}' "$1" 2>/dev/null || true)" == "$COMPOSE_PROJECT_NAME" ]]
}

run_round() {
  local round=$1
  compose run --no-deps --name "$(runner_name "$round")" runner \
    bash compose-e2e-runner.sh "$round" 2>&1 | tee "$output/$round-runner.log"
}

reconcile_ledger() {
  docker cp "$(runner_name app):/e2e/test-results/compose-main-round.json" "$output/compose-main-round.json" || return
  compose exec -T db node --experimental-sqlite -e "$(cat scripts/compose-e2e-ledger.js)" \
    <"$output/compose-main-round.json" | tee "$output/split-ledger.json"
}

collect_reports() {
  local failed=$1 name round code=0
  compose ps -a >"$output/compose-ps.txt" 2>&1 || code=1
  if [[ $failed == true ]]; then
    compose logs --no-color >"$output/compose.log" 2>&1 || true
  fi
  for round in console app; do
    name="$(runner_name "$round")"
    if owns_runner "$name"; then
      docker cp "$name:/e2e/test-results/." "$output/" || code=1
    fi
  done
  printf 'Compose E2E results: %s\n' "$output"
  return "$code"
}

remove_stack() {
  local name round code=0
  for round in console app; do
    name="$(runner_name "$round")"
    if owns_runner "$name"; then
      docker rm -f "$name" >/dev/null || code=1
    fi
  done
  compose down --volumes --remove-orphans --rmi all || code=1
  return "$code"
}

save_ci_state() {
  (umask 077; mkdir "$LOTO_E2E_STATE_DIR" && printf '%s\n' \
    "$COMPOSE_PROJECT_NAME" "$LOTO_E2E_VOICE_DIR" "$LOTO_E2E_DB_TOKEN" "$LOTO_E2E_CONSOLE_TOKEN" \
    "$LOTO_E2E_ADMIN_PASSWORD" "$LOTO_E2E_ADMIN_SALT" "$LOTO_E2E_ADMIN_HASH" \
    >"$LOTO_E2E_STATE_DIR/state")
}

load_ci_state() {
  local state="$LOTO_E2E_STATE_DIR/state"
  if [[ ! -f $state || -L $state ]]; then
    echo 'Missing private Compose E2E state; run the prepare phase first.' >&2
    return 1
  fi
  {
    IFS= read -r COMPOSE_PROJECT_NAME &&
    IFS= read -r LOTO_E2E_VOICE_DIR &&
    IFS= read -r LOTO_E2E_DB_TOKEN &&
    IFS= read -r LOTO_E2E_CONSOLE_TOKEN &&
    IFS= read -r LOTO_E2E_ADMIN_PASSWORD &&
    IFS= read -r LOTO_E2E_ADMIN_SALT &&
    IFS= read -r LOTO_E2E_ADMIN_HASH
  } <"$state" || return
  [[ $COMPOSE_PROJECT_NAME =~ ^loto-e2e-[0-9a-f]{16}$ &&
    $LOTO_E2E_DB_TOKEN =~ ^[0-9a-f]{64}$ && $LOTO_E2E_CONSOLE_TOKEN =~ ^[0-9a-f]{64}$ &&
    $LOTO_E2E_ADMIN_PASSWORD =~ ^[0-9a-f]{64}$ && $LOTO_E2E_ADMIN_SALT =~ ^[0-9a-f]{32}$ &&
    $LOTO_E2E_ADMIN_HASH =~ ^[0-9a-f]{64}$ ]] || return 1
  export COMPOSE_PROJECT_NAME LOTO_E2E_VOICE_DIR LOTO_E2E_DB_TOKEN LOTO_E2E_CONSOLE_TOKEN \
    LOTO_E2E_ADMIN_PASSWORD LOTO_E2E_ADMIN_SALT LOTO_E2E_ADMIN_HASH
  init_output
}

run_phase() {
  case "$1" in
    build) build_images ;;
    discover) run_check 'Validate browser test discovery without network access' discover_browser_checks ;;
    start) start_stack ;;
    console) run_check 'Test Console: full BotSing round' run_round console ;;
    app) run_check 'Main app: full split-stack BotSing round' run_round app ;;
    ledger) run_check 'Reconcile browser results with the split SQLite ledger' reconcile_ledger ;;
    collect) run_check 'Collect Compose diagnostics and browser reports' collect_reports "${2:-false}" ;;
    cleanup) run_check 'Remove the isolated Compose project' --group remove_stack ;;
    *) echo "Unknown Compose E2E phase: $1" >&2; return 2 ;;
  esac
}

if (( $# > 0 )); then
  : "${LOTO_E2E_STATE_DIR:?Set a private job-local directory for phased Compose state}"
  if [[ $1 == prepare ]]; then
    run_check 'Validate the voice library' preflight_voice
    run_check 'Initialize the isolated Compose project' initialize
    run_check 'Save private job state' save_ci_state
  else
    load_ci_state
    if [[ $1 == cleanup ]]; then
      trap 'rm -f -- "$LOTO_E2E_STATE_DIR/state"' EXIT
    fi
    run_phase "$@"
  fi
  exit
fi

run_check 'Validate the voice library' preflight_voice
run_check 'Initialize the isolated Compose project' initialize
init_output
local_cleanup() {
  local code=$? failed=false
  trap - EXIT
  if (( code != 0 )); then failed=true; fi
  run_phase collect "$failed" || { if (( code == 0 )); then code=1; fi; }
  run_phase cleanup || { if (( code == 0 )); then code=1; fi; }
  exit "$code"
}
trap local_cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
for phase in build start console app ledger; do run_phase "$phase"; done
