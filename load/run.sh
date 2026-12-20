#!/usr/bin/env bash
set -euo pipefail
# Run only against the isolated Compose project documented in README.md.
api=zugzwang-chess-load-api-1
if docker exec "$api" test -f /tmp/zz-fixture; then
  echo "Existing run detected" >&2
  exit 1
fi
docker cp load/observe.mjs "$api":/app/apps/api/observe.mjs
docker exec -w /app/apps/api "$api" node observe.mjs "${1:-600}" &
observer=$!
until docker exec "$api" test -f /tmp/zz-fixture; do
  kill -0 "$observer" || exit 1
  sleep 1
done
{
  docker exec "$api" cat /tmp/zz-fixture
  cat load/http.js
} | docker run --rm -i --network zugzwang-chess-load_default grafana/k6:1.4.2 run --quiet - || status=$?
wait "$observer"
exit "${status:-0}"
