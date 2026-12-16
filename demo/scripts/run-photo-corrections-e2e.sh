#!/usr/bin/env bash
# #1005：每次重建自己的示範資料，log、合成照片與截圖都留在 repo 外。
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
export DEMO_WORK_DIR="${DEMO_WORK_DIR:-${TMPDIR:-/tmp}/if-photo-corrections}"
export PHOTO_CORRECTIONS_DIR
PHOTO_CORRECTIONS_DIR="${PHOTO_CORRECTIONS_DIR:-$DEMO_WORK_DIR/screenshots}"
export BACKEND_PORT="${BACKEND_PORT:-18430}"
export FRONTEND_PORT="${FRONTEND_PORT:-18431}"
export DEMO_BASE_URL="http://localhost:$FRONTEND_PORT"
export PHOTO_CORRECTIONS_FIXTURE="$DEMO_WORK_DIR/initial.jpg"
export PHOTO_CORRECTIONS_REPLACEMENT="$DEMO_WORK_DIR/replacement.jpg"
mkdir -p "$DEMO_WORK_DIR" "$PHOTO_CORRECTIONS_DIR"
# 不讓前一輪成功結果或失敗截圖混進這次證據。
rm -f "$PHOTO_CORRECTIONS_DIR/result.json" \
  "$PHOTO_CORRECTIONS_DIR/failed.png" \
  "$PHOTO_CORRECTIONS_DIR/retry-375.png" \
  "$PHOTO_CORRECTIONS_DIR/replacement-editor-375.png" \
  "$PHOTO_CORRECTIONS_DIR/replacement-editor-768.png"
trap '"$HERE/scripts/stop.sh"' EXIT
"$HERE/scripts/start.sh" >"$DEMO_WORK_DIR/start.log" 2>&1
"$REPO/backend/.venv/bin/python" "$HERE/scripts/evidence_photos.py" \
  "$PHOTO_CORRECTIONS_FIXTURE"
"$REPO/backend/.venv/bin/python" - \
  "$PHOTO_CORRECTIONS_REPLACEMENT" <<'PY'
import sys
from PIL import Image, ImageDraw

# 不只換編號：整張配色與圖案不同，換圖像素不能靠微小字樣區分。
image = Image.new("RGB", (1200, 800), (210, 20, 150))
draw = ImageDraw.Draw(image)
draw.ellipse((300, 100, 900, 700), fill=(0, 220, 230))
draw.line((0, 0, 1200, 800), fill=(255, 230, 0), width=100)
image.save(sys.argv[1], "JPEG", quality=90)
PY
node "$HERE/e2e/photo-corrections-acceptance.mjs"
