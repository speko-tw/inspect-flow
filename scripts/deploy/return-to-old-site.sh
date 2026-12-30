#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ "${1:-}" = --help ]; then
  exec bash "$SCRIPT_DIR/upgrade-site.sh" --help
fi
exec bash "$SCRIPT_DIR/upgrade-site.sh" rollback "$@"
