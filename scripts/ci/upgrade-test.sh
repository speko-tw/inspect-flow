#!/usr/bin/env bash
# 單一入口供本機與 CI 共用，逾時與清理由執行器統一處理。
set -euo pipefail
cd "$(dirname "$0")/../.."
exec "${PYTHON:-python3}" scripts/ci/upgrade_test.py "$@"
