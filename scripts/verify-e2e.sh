#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# This test mutates a game. Only permit our disposable cluster's loopback port.
[[ $(docker port k3d-loto-verify-serverlb 31000/tcp) == '127.0.0.1:3000' ]] || exit 1
[[ $(kubectl --context k3d-loto-verify get nodes -o name) == 'node/k3d-loto-verify-server-0' ]] || exit 1
LOTO_VERIFY_PASSWORD=$(kubectl --context k3d-loto-verify -n loto get secret verify-client \
  -o jsonpath='{.data.password}' | base64 -D)
export LOTO_VERIFY_PASSWORD
LOTO_VERIFY_CLUSTER=1 npm run test:e2e
