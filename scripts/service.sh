#!/usr/bin/env bash
set -euo pipefail

die() { echo "$*" >&2; exit 1; }
usage() {
  die "Usage: $0 <headlamp|test-console> <status|on|off> --context <k3d-loto|k3d-loto-verify> [--image-tag TAG]"
}

name=${1:-}
action=${2:-}
case "$name" in
  headlamp) namespace=kube-system; url=http://localhost:4466/ ;;
  test-console) namespace=loto; url=http://localhost:3002/test-console.html ;;
  *) usage ;;
esac
case "$action" in
  on) target=1 ;;
  off) target=0 ;;
  status) ;;
  *) usage ;;
esac
shift 2
context=${KUBE_CONTEXT:-}
tag=${IMAGE_TAG:-}
while (($#)); do
  (($# >= 2)) || usage
  case "$1" in
    --context) context=$2 ;;
    --image-tag) [[ $name == test-console && $action == on ]] || usage; tag=$2 ;;
    *) usage ;;
  esac
  shift 2
done
case "$context" in
  k3d-loto|k3d-loto-verify) ;;
  *) usage ;;
esac

chart="$(cd "$(dirname "$0")/.." && pwd)/helm/$name"
k() { kubectl --context "$context" -n "$namespace" --request-timeout=15s "$@"; }
h() { helm --kube-context "$context" -n "$namespace" "$@"; }
release_status() {
  h list --filter "^${name}$" -o json | jq -er '.[0].status // "absent"'
}

inspect() {
  local deployment selector
  deployment=$(k get deployment "$name" -o json)
  desired=$(jq -er '.spec.replicas' <<<"$deployment")
  ready=$(jq -r '.status.readyReplicas // 0' <<<"$deployment")
  account=$(jq -r '.spec.template.spec.serviceAccountName // "default"' <<<"$deployment")
  selector=$(jq -er '.spec.selector.matchLabels | to_entries | map("\(.key)=\(.value)") | join(",") | select(length>0)' <<<"$deployment")
  pods=$(k get pods -l "$selector" -o json | jq -er '.items | length')
  port=$(k get service "$name" -o json | jq -er '.spec.ports[0].nodePort // "none"')
  endpoints=$(k get endpointslices.discovery.k8s.io -l "kubernetes.io/service-name=$name" -o json |
    jq -er '[.items[].endpoints[]? | select(.conditions.ready == true)] | length')
}

report() {
  echo "context=$context release=$namespace/$name helm=$state desired=$desired ready=$ready pods=$pods readyEndpoints=$endpoints nodePort=$port url=$url"
  if [[ $desired == 0 ]]; then echo "NodePort may remain reserved while off."; fi
}

state=$(release_status)
if [[ $state == absent ]]; then
  echo "context=$context release=$namespace/$name helm=absent"
  [[ $action == on ]] || exit 0
else
  inspect
  if [[ $action == status ]]; then report; exit 0; fi
  [[ $state == deployed ]] || die "Review Helm release state '$state' before toggling."
  if [[ $name == headlamp && $account != loto-headlamp-runtime ]]; then
    die "Refusing to replace a legacy Headlamp release. Review its chart and RBAC first."
  fi
fi

if [[ $name == test-console && $action == on ]]; then
  token_present=$(k get secret console-auth -o 'go-template={{if .data.token}}yes{{end}}')
  [[ $token_present == yes ]] || die "Missing nonempty console-auth key token in loto."
fi

if [[ $state == absent ]]; then
  if [[ $name == test-console ]]; then
    [[ $tag =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$ ]] || die "First install requires --image-tag TAG."
    h install "$name" "$chart" --set replicaCount=1 --set-string image.repository=lototet-app,image.tag="$tag" --wait --timeout 3m
  else
    h install "$name" "$chart" --set replicaCount=1 --wait --timeout 3m
  fi
elif [[ $desired != "$target" ]]; then
  h upgrade "$name" "$chart" --reuse-values --set replicaCount="$target" --wait --timeout 3m
fi

# Helm can finish before terminating pods disappear or EndpointSlices converge.
state=$(release_status)
deadline=$((SECONDS + 180))
while true; do
  inspect
  if [[ $state == deployed && $desired == "$target" && $ready == "$target" && $pods == "$target" ]]; then
    if (( (target == 0 && endpoints == 0) || (target == 1 && endpoints > 0) )); then
      report
      exit 0
    fi
  fi
  if ((SECONDS >= deadline)); then report; die "Timed out waiting for $name $action"; fi
  sleep 2
done
