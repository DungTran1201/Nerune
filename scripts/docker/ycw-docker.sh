#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
cd "${REPO_ROOT}"

ACTION="${1:-status}"
export YCW_IMAGE_TAG="${YCW_IMAGE_TAG:-dev}"
export KMS_MASTER_KEY="${KMS_MASTER_KEY:-ycw-local-docker-dev-kms-key-change-in-prod}"

case "${ACTION}" in
  build)
    docker compose build control-plane workspace-preview
    docker compose --profile sidecar build ai-runtime
    docker compose --profile ci build ci-gate
    ;;
  up)
    docker compose up -d --build --wait
    docker compose ps
    ;;
  down)
    docker compose --profile sidecar --profile ci down
    ;;
  restart)
    docker compose restart
    docker compose ps
    ;;
  status)
    docker images "yourcustomwaifu/*"
    docker compose ps -a
    docker volume ls --filter "name=ycw_sqlite_data"
    ;;
  logs)
    docker compose logs --tail=100 "${2:-}"
    ;;
  test)
    docker compose --profile ci run --rm ci-gate
    ;;
  sidecar-health)
    docker compose --profile sidecar run --rm ai-runtime python -m ycw_runtime.main --health-check
    ;;
  clean)
    docker compose --profile sidecar --profile ci down -v --remove-orphans
    ;;
  *)
    echo "Usage: $0 {build|up|down|restart|status|logs|test|sidecar-health|clean}" >&2
    exit 1
    ;;
esac
