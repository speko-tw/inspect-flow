#!/usr/bin/env bash
# 完成驗證（T10）真後端走查：每次重建自己的示範資料，照片、log 與截圖
# 全部留在 repo 外；需要保存截圖時由 COMPLETION_DIR 指定位置。
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
DEFAULT_WORK_DIR=/private/tmp/inspectflow-completion-demo
export DEMO_WORK_DIR="${DEMO_WORK_DIR:-$DEFAULT_WORK_DIR}"
export COMPLETION_DIR="${COMPLETION_DIR:-$DEMO_WORK_DIR/screenshots}"
export BACKEND_PORT="${BACKEND_PORT:-18420}"
export FRONTEND_PORT="${FRONTEND_PORT:-18421}"
export DEMO_BASE_URL="http://localhost:$FRONTEND_PORT"
# 合成照片與啟動 log 放工作目錄，不落進可能受版本控制的截圖目錄。
export COMPLETION_FIXTURE="$DEMO_WORK_DIR/demo.jpg"
mkdir -p "$DEMO_WORK_DIR" "$COMPLETION_DIR"
trap '"$HERE/scripts/stop.sh"' EXIT
"$HERE/scripts/start.sh" >"$DEMO_WORK_DIR/start.log" 2>&1
"$REPO/backend/.venv/bin/python" "$HERE/scripts/evidence_photos.py" \
  "$COMPLETION_FIXTURE"
node "$HERE/e2e/completion-acceptance.mjs"
# 縮小截圖體積（提交進 repo 的版本用）；失敗只警告，不影響走查結果。
if [ "${COMPLETION_OPTIMIZE:-1}" = 1 ]; then
  "$REPO/backend/.venv/bin/python" "$HERE/scripts/optimize_screenshots.py" \
    "$COMPLETION_DIR" || echo "警告：截圖最佳化失敗，保留原始 PNG" >&2
fi
