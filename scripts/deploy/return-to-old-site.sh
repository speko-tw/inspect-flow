set -euo pipefail
if [ ! -r ./restore-functions.sh ]; then
  printf '純函式檔 ./restore-functions.sh 不存在或不可讀；尚未開始停止站台。\n' >&2
  docker compose ps -a >&2 || true
  printf '依 §4.5 重新抽取並保存整份 restore-functions.sh，再執行 bash ./rollback-step8.sh。\n' >&2
  exit 2
fi
if [ ! -r "$STEP8_STATE_FILE" ]; then
  printf '4.5 state 檔不存在或不可讀：%s；尚未開始停止站台。\n' "$STEP8_STATE_FILE" >&2
  docker compose ps -a >&2 || true
  printf '先核對 4.5 輸出的專用暫存路徑與原選擇。不要改選 upgrade-return，也不要刪除現有 target。若 state 確實遺失，依 §4.5 以同一份備份重做 upgrade-copy 的 check-only 與確認，使用新輸出的 state/temp 路徑，再重新產生此執行器。\n' >&2
  exit 2
fi
source ./restore-functions.sh
source "$STEP8_STATE_FILE"
export INSPECTFLOW_UPGRADE_SAVE_PATH_FILE="$STEP8_SAVE_POINTER"
rollback_saved_site() (
  set -euo pipefail
  local step8_stage='讀取 4.2 SAVE'
  step8_failure() {
    local status=$?
    local site_state='站台狀態尚未確認'
    trap - ERR
    case "$step8_stage" in
      '讀取 4.2 SAVE')
        site_state='尚未開始停止；SAVE 載入失敗，請執行 docker compose ps -a 查目前容器狀態'
        if ! docker compose ps -a >&2; then
          printf '狀態查詢未成功；請手動執行 docker compose ps -a。\n' >&2
        fi
        ;;
      '以 SAVE Compose 停止目前站台')
        site_state='停止命令未確認完成；請看下方 Compose ps -a 結果'
        if ! saved_original ps -a >&2; then
          printf 'SAVE Compose 狀態查詢失敗；請手動執行 docker compose ps -a。\n' >&2
        fi
        ;;
      '還原部署檔與設定'|'核對 SAVE digest')
        site_state='停止命令已成功，站台已停止'
        ;;
      '啟動 SAVE 站台並等待健康檢查')
        site_state='已送出啟動，健康檢查尚未完成；請看下方 Compose ps -a 結果'
        if ! rollback ps -a >&2; then
          printf 'SAVE Compose 狀態查詢失敗；請手動執行 docker compose ps -a。\n' >&2
        fi
        ;;
      '驗證 API 與資料完整性')
        site_state='啟動命令已完成，但 API 或資料驗證未通過；服務可能仍在執行，請看下方 Compose ps -a 結果'
        if ! rollback ps -a >&2; then
          printf 'SAVE Compose 狀態查詢失敗；請手動執行 docker compose ps -a。\n' >&2
        fi
        ;;
    esac
    printf '第 8 步在「%s」失敗（exit %s）；%s。修正原因後可照抄重入：bash ./rollback-step8.sh\n' \
      "$step8_stage" "$status" "$site_state" >&2
    exit "$status"
  }
  trap step8_failure ERR
  load_upgrade_save
  step8_stage='以 SAVE Compose 停止目前站台'
  saved_original down             # 不加 -v
  step8_stage='還原部署檔與設定'
  restore_saved_deployment_files
  ROLLBACK_OVERRIDE="$INSPECTFLOW_RESTORE_TEMP/original-image.yaml"
  write_saved_image_override "$ROLLBACK_OVERRIDE"
  unset COMPOSE_FILE INSPECTFLOW_RESTORE_TARGET INSPECTFLOW_IMAGE_TAG
  rollback() { original -f "$ROLLBACK_OVERRIDE" "$@"; }
  step8_stage='核對 SAVE digest'
  EXPECTED_ROLLBACK_IMAGE="$SAVED_IMAGE_REF"
  ROLLBACK_IMAGES="$(rollback config --images | sort -u)"
  if [ "$ROLLBACK_IMAGES" != "$EXPECTED_ROLLBACK_IMAGE" ]; then
    echo 'Compose 未鎖定 app/migrate/initialize 到 SAVE digest' >&2
    false
  fi
  step8_stage='啟動 SAVE 站台並等待健康檢查'
  rollback up -d --wait --wait-timeout 120
  step8_stage='驗證 API 與資料完整性'
  rollback exec -T app python -c \
    'from urllib.request import urlopen; r=urlopen("http://127.0.0.1:8000/api/v1/version", timeout=10); assert r.status == 200'
  rollback exec -T app python -m app.cli.integrity_report --json > back.json
  KEEP='{alembic: .alembic.revisions, tables, photos, files: .uploads.file_count, bytes: .uploads.total_bytes}'
  diff <(jq -S "$KEEP" baseline.json) <(jq -S "$KEEP" back.json)
  trap - ERR
)
rollback_saved_site
