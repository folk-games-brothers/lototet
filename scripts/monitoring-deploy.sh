#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../helm/monitoring"

case "${1:-}:$#" in
  --render:1) mode=render ;;
  k3d-loto-verify:1) mode=deploy ;;
  --refresh-dashboards:2)
    [[ $2 == k3d-loto-verify ]] || exit 2
    mode=refresh ;;
  *) echo "Usage: $0 --render | k3d-loto-verify | --refresh-dashboards k3d-loto-verify" >&2; exit 2 ;;
esac

if [[ $mode != render ]]; then
  kube=(kubectl --context k3d-loto-verify)
  nodes=$("${kube[@]}" get nodes -o name)
  [[ -n $nodes ]] || exit 1
  while read -r node; do
    [[ $node =~ ^node/k3d-loto-verify-(server|agent)-[0-9]+$ ]] || {
      echo "Unexpected node; refusing deployment" >&2; exit 1
    }
  done <<< "$nodes"
  "${kube[@]}" get namespace loto >/dev/null
  # NodePort exposure on macOS is controlled by the k3d Docker bindings.
  ports=$(docker ps --filter 'name=^/k3d-loto-verify-' --format '{{.Ports}}')
  python3 - "$ports" <<'PY'
import re, sys
bindings = re.findall(r'([^,\s]+):\d+->31001/tcp', sys.argv[1])
if not bindings or set(bindings) != {"127.0.0.1"}:
    sys.exit("Require k3d port mapping -p '127.0.0.1:3001:31001@server:0'")
PY
fi

verify_application() {
  local binding
  binding=$(docker port k3d-loto-verify-serverlb 31000/tcp)
  [[ $binding == "127.0.0.1:3000" ]] || {
    echo "Unexpected verify application port binding; refusing health check" >&2
    exit 1
  }
  local route
  for route in /health / /play.html /tv.html '/socket.io/?EIO=4&transport=polling'; do
    curl --fail --silent --show-error --max-time 5 "http://127.0.0.1:3000$route" >/dev/null
  done
  echo "Application gateway, operator pages and Engine.IO endpoint available"
}

checksum=$(shasum -a 256 probes.py | cut -d' ' -f1)
charts() {
  chart prometheus https://prometheus-community.github.io/helm-charts 31.3.1
  if [[ $mode != refresh ]]; then
    chart loki https://grafana.github.io/helm-charts 7.8.0
  fi
  chart alloy https://grafana.github.io/helm-charts 1.17.0
  chart grafana https://grafana-community.github.io/helm-charts 15.7.1 \
    --set-string "podAnnotations.probe-checksum=$checksum"
}

chart() {
  local name=$1 repo=$2 version=$3
  shift 3
  local args=("$name" "$name" --repo "$repo" --version "$version" -n monitoring -f "$name-values.yaml" "$@")
  if [[ $mode == render ]]; then
    helm template "${args[@]}" >/dev/null
    echo "Rendered $name $version"
  else
    helm upgrade --install "${args[@]}" --kube-context k3d-loto-verify \
      --create-namespace --wait --timeout 8m --hide-notes
  fi
}

if [[ $mode == render ]]; then
  python3 dashboards.py >/dev/null
  python3 -c 'import ast; ast.parse(open("probes.py").read())'
  python3 -m unittest -v test_probes test_dashboards
else
  if [[ $mode == refresh ]]; then verify_application; fi
  "${kube[@]}" create namespace monitoring --dry-run=client -o yaml | "${kube[@]}" apply -f -
  python3 dashboards.py | "${kube[@]}" -n monitoring apply -f -
  "${kube[@]}" -n monitoring create configmap loto-probes --from-file=probes.py \
    --dry-run=client -o yaml | "${kube[@]}" -n monitoring apply -f -
fi
charts
if [[ $mode == refresh ]]; then verify_application; fi
