#!/usr/bin/env bash
set -euo pipefail

set -a
. ./.env
set +a

WahaUrl="${WAHA_URL:-http://127.0.0.1:${WAHA_DASHBOARD_PORT:-43127}}"
WahaSession="${WAHA_SESSION:-default}"

if [ -z "${WAHA_API_KEY}" ]; then
  echo "WAHA_API_KEY is empty in .env" >&2
  exit 1
fi

if [ -z "${WAHA_WEBHOOK_TOKEN}" ]; then
  echo "WAHA_WEBHOOK_TOKEN is empty in .env" >&2
  exit 1
fi

echo "Waiting for WAHA at ${WahaUrl}..."
for attempt in $(seq 1 30); do
  if curl -fsS "${WahaUrl}/api/sessions" -H "X-Api-Key: ${WAHA_API_KEY}" >/dev/null; then
    break
  fi
  if [ "${attempt}" -eq 30 ]; then
    echo "WAHA did not become ready in time." >&2
    exit 1
  fi
  sleep 2
done

curl --fail-with-body -sS -X POST "${WahaUrl}/api/sessions/" \
  -H "X-Api-Key: ${WAHA_API_KEY}" \
  -H 'Content-Type: application/json' \
  -d "{\"name\":\"${WahaSession}\",\"config\":{\"webhooks\":[{\"url\":\"http://agent:8080/waha/webhook\",\"events\":[\"message.any\",\"session.status\"],\"customHeaders\":[{\"name\":\"X-WA-Webhook-Token\",\"value\":\"${WAHA_WEBHOOK_TOKEN}\"}],\"retries\":{\"policy\":\"exponential\",\"delaySeconds\":2,\"attempts\":8}}]}}" || true

curl --fail-with-body -sS -X POST "${WahaUrl}/api/sessions/${WahaSession}/start" \
  -H "X-Api-Key: ${WAHA_API_KEY}" \
  -H 'Content-Type: application/json'

echo
echo "Session ${WahaSession} started. Open the dashboard through SSH and scan the QR code."
