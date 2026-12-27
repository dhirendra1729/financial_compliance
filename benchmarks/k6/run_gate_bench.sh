#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:8080}"
TARGET_RPS="${TARGET_RPS:-1000}"
DURATION="${DURATION:-30s}"
TENANT_ID="${TENANT_ID:-TENANT_ALPHA}"
ROLE="${ROLE:-ANALYST}"
SUBJECT="${SUBJECT:-k6-bench-runner}"
SUMMARY_OUT="${SUMMARY_OUT:-benchmarks/k6/summary.json}"

if [ -z "${KFS_BEARER_TOKEN:-}" ]; then
  echo "Minting dev JWT token from ${BASE_URL}/api/v1/auth/dev-token ..."
  KFS_BEARER_TOKEN="$(curl -sf -X POST "${BASE_URL}/api/v1/auth/dev-token" \
    -H 'Content-Type: application/json' \
    -d "{\"tenantId\":\"${TENANT_ID}\",\"role\":\"${ROLE}\",\"subject\":\"${SUBJECT}\"}" \
    | python3 -c 'import sys, json; print(json.load(sys.stdin)["token"])')"
fi

echo "Warming up JVM & Caffeine AST cache..."
curl -sf -X POST "${BASE_URL}/api/v2/decisions/evaluate" \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${KFS_BEARER_TOKEN}" \
  -H "Idempotency-Key: k6-warmup-$(date +%s)" \
  -d '{"companyId":"WARMUP","companyType":"RBI_NBFC","operatingStates":["MH"],"targetState":"MH","asOfDate":"2026-06-01","facts":{"stated_apr_pct":17.1}}' \
  >/dev/null

mkdir -p "$(dirname "${SUMMARY_OUT}")"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if command -v k6 >/dev/null 2>&1; then
  k6 run \
    -e BASE_URL="${BASE_URL}" \
    -e KFS_BEARER_TOKEN="${KFS_BEARER_TOKEN}" \
    -e TARGET_RPS="${TARGET_RPS}" \
    -e DURATION="${DURATION}" \
    --summary-export="${SUMMARY_OUT}" \
    "${SCRIPT_DIR}/decision_gate_load.js"
else
  echo "Native k6 not found; using grafana/k6 Docker image..."
  docker run --rm --network=host \
    --user "$(id -u):$(id -g)" \
    -e BASE_URL="${BASE_URL}" \
    -e KFS_BEARER_TOKEN="${KFS_BEARER_TOKEN}" \
    -e TARGET_RPS="${TARGET_RPS}" \
    -e DURATION="${DURATION}" \
    -v "${SCRIPT_DIR}:/bench:ro" \
    -v "$(cd "$(dirname "${SUMMARY_OUT}")" && pwd):/out" \
    grafana/k6 run \
    --summary-export="/out/$(basename "${SUMMARY_OUT}")" \
    /bench/decision_gate_load.js
fi

