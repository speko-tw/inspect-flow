#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMMAND="${1:-}"
[ -n "$COMMAND" ] || { echo '請指定操作' >&2; exit 2; }
shift
if [ "$COMMAND" = --help ] || [ "$COMMAND" = help ]; then
  printf '用法：%s baseline | prepare-copy FULL_REF [--allow-domain-reset]\n' \
    "${0##*/}"
  printf '  activate-target [--allow-domain-reset]\n'
  printf '  verify | rollback\n'
  exit 0
fi
PROJECT_DIR="$PWD"
PROJECT_DIR_SET=0
COMMAND_ARGS=()
while [ "$#" -gt 0 ]; do
  if [ "$1" = --project-dir ]; then
    [ "$#" -ge 2 ] || { echo '缺少部署目錄' >&2; exit 2; }
    [ "$PROJECT_DIR_SET" -eq 0 ] || {
      echo '--project-dir 只能指定一次' >&2
      exit 2
    }
    PROJECT_DIR="$2"
    PROJECT_DIR_SET=1
    shift 2
  else
    COMMAND_ARGS+=("$1")
    shift
  fi
done
set -- "${COMMAND_ARGS[@]}"
cd "$PROJECT_DIR"
PROJECT_DIR="$PWD"
# shellcheck source=scripts/deploy/restore-functions.sh
source "$SCRIPT_DIR/restore-functions.sh"


make_image_override() {
  local image_ref="$1" target="$2" temp service
  printf '%s\n' "$image_ref" | \
    grep -Eq '^.+@sha256:[0-9a-f]{64}$' || {
      echo '目標 image 必須是完整 digest reference' >&2
      return 1
    }
  temp="$(mktemp "$PROJECT_DIR/.upgrade-image.XXXXXXXX")" || return 1
  {
    printf 'services:\n'
    for service in app migrate initialize; do
      printf '  %s:\n    image: %s\n' "$service" "$image_ref"
    done
  } > "$temp" || { rm -f "$temp"; return 1; }
  chmod 600 "$temp" || { rm -f "$temp"; return 1; }
  if [ -e "$target" ] || [ -L "$target" ]; then
    if [ -L "$target" ] || [ ! -f "$target" ]; then
      rm -f "$temp"
      echo "image override 不是一般檔案：$target" >&2
      return 1
    fi
    if cmp -s "$temp" "$target"; then
      rm -f "$temp"
    else
      mv -f "$temp" "$target" || { rm -f "$temp"; return 1; }
    fi
  else
    mv -f "$temp" "$target" || { rm -f "$temp"; return 1; }
  fi
}


verify_runtime() {
  local compose_fn="$1" config_json configured_ref container image_id
  local configured_id prefix expected_mounts running_mounts
  config_json="$("$compose_fn" config --format json)"
  configured_ref="$(printf '%s\n' "$config_json" | jq -er \
    '[.services.app.image, .services.migrate.image,
     .services.initialize.image] | unique |
     if length == 1 then .[0] else error("服務 image 不一致") end')"
  printf '%s\n' "$configured_ref" | \
    grep -Eq '^.+@sha256:[0-9a-f]{64}$'
  container="$("$compose_fn" ps -q app)"
  test -n "$container" || { echo 'app 尚未啟動' >&2; return 1; }
  image_id="$(docker inspect --format '{{.Image}}' "$container")"
  configured_id="$(docker image inspect "$configured_ref" \
    --format '{{.Id}}')"
  test "$image_id" = "$configured_id" || {
    echo '執行中 app image 與完整 digest 設定不符' >&2
    return 1
  }
  prefix="$(docker_desktop_bind_prefix)" || return 1
  expected_mounts="$(printf '%s\n' "$config_json" | jq -cerS \
    '[. as $config | .services.app.volumes[]? |
      {type, target,
       source: (if .type == "bind" then .source
         else ($config.volumes[.source].name //
           ($config.name + "_" + .source)) end)}]
     | sort_by(.target)')"
  running_mounts="$(docker inspect "$container" --format '{{json .Mounts}}' | \
    jq -cerS --arg prefix "$prefix" \
      '[.[] | {type: (.Type | ascii_downcase), target: .Destination,
        source: (if .Type == "bind" and $prefix != "" and
          (.Source | startswith($prefix + "/"))
          then (.Source | ltrimstr($prefix))
          else (if .Type == "bind" then .Source else .Name end) end)}]
       | sort_by(.target)')"
  test "$running_mounts" = "$expected_mounts" || {
    echo '執行中 app mounts 與 Compose 設定不符' >&2
    return 1
  }
  "$compose_fn" exec -T app python -c '
from urllib.request import urlopen
response = urlopen("http://127.0.0.1:8000/api/v1/health", timeout=10)
assert response.status == 200
'
}

verify_layout() {
  local image_ref="$1" config_json service source overlay
  local -a overlays=()
  shift
  for overlay in "$@"; do overlays+=(-f "$overlay"); done
  if [ "${#overlays[@]}" -gt 0 ]; then
    config_json="$(normal "${overlays[@]}" config --format json)" || {
      echo 'Compose layout 前置檢查失敗；尚未執行 migration。' >&2
      return 1
    }
  else
    config_json="$(normal config --format json)" || {
      echo 'Compose layout 前置檢查失敗；尚未執行 migration。' >&2
      return 1
    }
  fi
  if [ "$(printf '%s\n' "$config_json" | jq -er \
    '[.services.app.image, .services.migrate.image,
     .services.initialize.image]
     | unique
     | if length == 1 then .[0]
       else error("三個服務 image 不一致") end')" != "$image_ref" ]; then
    echo 'Compose layout 的三服務 image 與完整目標 digest 不符。' >&2
    echo '尚未執行 migration；保留 SAVE、state 與 target。' >&2
    return 1
  fi
  for service in app migrate initialize; do
    source="$(printf '%s\n' "$config_json" | jq -er \
      --arg service "$service" \
      '.services[$service].volumes[]? |
       select(.target == "/data") | .source')" || {
      echo "Compose layout 缺少 $service 的 /data mount。" >&2
      echo '尚未執行 migration；保留 SAVE、state 與 target。' >&2
      return 1
    }
    if [ "$source" != "$INSPECTFLOW_RESTORE_TARGET/data" ]; then
      echo "Compose layout 的 $service /data 未指向隔離 target。" >&2
      echo '尚未執行 migration；保留 SAVE、state 與 target。' >&2
      return 1
    fi
  done
  source="$(printf '%s\n' "$config_json" | jq -er \
    '.services.app.volumes[]? |
     select(.target == "/uploads") | .source')" || {
    echo 'Compose layout 缺少 app 的 /uploads mount。' >&2
    echo '尚未執行 migration；保留 SAVE、state 與 target。' >&2
    return 1
  }
  if [ "$source" != "$INSPECTFLOW_RESTORE_TARGET/uploads" ]; then
    echo 'Compose layout 的 app /uploads 未指向隔離 target。' >&2
    echo '尚未執行 migration；保留 SAVE、state 與 target。' >&2
    return 1
  fi
}

capture_baseline() (
  trap - ERR
  local image_override
  load_upgrade_save
  sync_image_ref
  image_override="$(mktemp "$PROJECT_DIR/.baseline-image.XXXXXXXX")"
  trap 'rm -f "$image_override"' EXIT
  make_image_override "$SAVED_IMAGE_REF" "$image_override"
  atomic_report "$PROJECT_DIR/baseline.json" \
    saved_original -f "$image_override" run --rm --no-deps -T app \
    python -m app.cli.integrity_report --json
)
prepare_copy() {
  RECOVERY_ACTION=rollback
  local image_ref="$1" allow_reset="${2:-0}" override
  restore_state_load "$(restore_state_path "$PROJECT_DIR")"
  export INSPECTFLOW_RESTORE_TARGET INSPECTFLOW_RESTORE_BACKUPS
  export INSPECTFLOW_RESTORE_TEMP INSPECTFLOW_RESTORE_TOOL_IMAGE
  export INSPECTFLOW_SELINUX RESTORE_ALLOW
  if [ "$RESTORE_PURPOSE" != upgrade-copy ] || \
    [ "$RESTORE_STAGE" != complete ]; then
      echo '請先完成 upgrade-copy 的選擇、檢查與還原' >&2
      return 2
  fi
  [ -s "$PROJECT_DIR/baseline.json" ] || {
    echo '缺少停機前 baseline.json；先完成 4.2 與 SAVE baseline' >&2
    return 2
  }
  [ "$image_ref" = "$INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF" ] || {
    echo '目標 digest 與固定 restore state 不符，停止' >&2
    return 2
  }
  if version_needs_new_tool "$SAVED_BACKUP_VERSION" && \
    [ "$allow_reset" != 1 ]; then
    echo '此舊版資料需明確允許 domain reset；可加 --allow-domain-reset。' >&2
    return 2
  fi
  authenticate_env_write
  RECOVERY_ACTION=rollback
  recovery_mark_migration_started \
    "$PROJECT_DIR/.inspectflow-upgrade-recovery.env"
  docker image inspect "$image_ref" >/dev/null
  override="$PROJECT_DIR/compose.upgrade-image.yaml"
  make_image_override "$image_ref" "$override"
  export INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF="$image_ref"
  export INSPECTFLOW_RESTORE_TOOL_IMAGE="$image_ref"
  verify_layout "$image_ref" compose.restore-layout.yaml \
    compose.upgrade-image.yaml
  persist_restore_compose_files \
    compose.restore-layout.yaml compose.upgrade-image.yaml
  unset COMPOSE_FILE
  verify_layout "$image_ref"
  normal pull
  normal run --rm --no-deps -T app \
    python -m app.cli.validate_deployment_config
  if version_needs_new_tool "$SAVED_BACKUP_VERSION"; then
    normal run --rm --no-deps -T \
      -e INSPECTFLOW_ALLOW_DOMAIN_RESET=1 migrate
  else
    normal run --rm --no-deps -T migrate
  fi
  atomic_report "$PROJECT_DIR/migrated.json" \
    normal run --rm --no-deps -T app \
    python -m app.cli.integrity_report --json
  normal up -d --wait --wait-timeout 120
  normal exec -T app python -c '
from urllib.request import urlopen
response = urlopen("http://127.0.0.1:8000/api/v1/version", timeout=10)
assert response.status == 200
'
  atomic_report "$PROJECT_DIR/after.json" \
    normal exec -T app python -m app.cli.integrity_report --json
  RESTORE_ACTIVE=1
  restore_state_write "$(restore_state_path "$PROJECT_DIR")"
  echo '複本升級、API 與完整性檢查完成；原資料維持不動。'
  printf '需要切回時：bash %q rollback --project-dir %q\n' \
    "$SCRIPT_DIR/upgrade-site.sh" "$PROJECT_DIR"
}


activate_target() {
  local allow_reset="${1:-0}" image_ref override
  restore_state_load "$(restore_state_path "$PROJECT_DIR")"
  if [ "$RESTORE_PURPOSE" != other ] || \
    [ "$RESTORE_STAGE" != complete ]; then
      echo '請先完成 other 備份還原' >&2
      return 2
  fi
  image_ref="$INSPECTFLOW_RESTORE_TOOL_IMAGE"
  if version_needs_new_tool "$BACKUP_VERSION" && \
    [ "$allow_reset" != 1 ]; then
    ACTIVATE_RESET_REQUIRED=1
    echo '此舊版備份需明確允許 domain reset；尚未執行 migration。' >&2
    echo '該旗標會清空還原複本的查驗單、照片紀錄與報告，請先確認。' >&2
    return 2
  fi
  export INSPECTFLOW_RESTORE_TARGET INSPECTFLOW_RESTORE_BACKUPS
  export INSPECTFLOW_RESTORE_TEMP INSPECTFLOW_RESTORE_TOOL_IMAGE
  export INSPECTFLOW_SELINUX RESTORE_ALLOW
  authenticate_env_write
  override="$PROJECT_DIR/compose.target-image.yaml"
  make_image_override "$image_ref" "$override"
  persist_restore_compose_files \
    compose.restore-layout.yaml compose.target-image.yaml
  unset COMPOSE_FILE
  verify_layout "$image_ref"
  normal pull
  normal run --rm --no-deps -T app \
    python -m app.cli.validate_deployment_config
  if version_needs_new_tool "$BACKUP_VERSION"; then
    normal run --rm --no-deps -T \
      -e INSPECTFLOW_ALLOW_DOMAIN_RESET=1 migrate
  else
    normal run --rm --no-deps -T migrate
  fi
  normal up -d --wait --wait-timeout 120
  verify_runtime normal
  atomic_report "$PROJECT_DIR/after-restore.json" \
    normal exec -T app python -m app.cli.integrity_report --json
  RESTORE_ACTIVE=1
  restore_state_write "$(restore_state_path "$PROJECT_DIR")"
  echo '還原 target 已啟用；API 與完整性檢查通過。'
}

rollback_copy() {
  local override expected actual proxy_path
  proxy_path="$(saved_read "$SAVE/upgrade-proxy-config-path")"
  authenticate_saved_deployment_files "$proxy_path"
  # 合併新版設定失敗也須能回切，不依賴可能無法解析的現行 Compose。
  saved_original down
  restore_saved_deployment_files
  override="$INSPECTFLOW_RESTORE_TEMP/original-image.yaml"
  make_image_override "$SAVED_IMAGE_REF" "$override"
  unset COMPOSE_FILE INSPECTFLOW_IMAGE_TAG
  actual="$(original -f "$override" config --images | sort -u)"
  expected="$SAVED_IMAGE_REF"
  test "$actual" = "$expected"
  original -f "$override" up -d --wait --wait-timeout 120
  original -f "$override" exec -T app python -c '
from urllib.request import urlopen
response = urlopen("http://127.0.0.1:8000/api/v1/version", timeout=10)
assert response.status == 200
'
  atomic_report "$INSPECTFLOW_RESTORE_TEMP/back.json" \
    original -f "$override" exec -T app \
    python -m app.cli.integrity_report --json
  compare_baseline "$INSPECTFLOW_RESTORE_TEMP/back.json"
  RESTORE_ACTIVE=0
  restore_state_write "$(restore_state_path "$PROJECT_DIR")"
}


compare_baseline() {
  python3 - "$PROJECT_DIR/baseline.json" "$1" <<'PY_COMPARE'
import json
import sys


def snapshot(path):
    with open(path) as stream:
        report = json.load(stream)
    return {
        "alembic": report["alembic"]["revisions"],
        "tables": report["tables"],
        "photos": report["photos"],
        "files": report["uploads"]["file_count"],
        "bytes": report["uploads"]["total_bytes"],
    }


if snapshot(sys.argv[1]) != snapshot(sys.argv[2]):
    raise SystemExit("原站完整性與停機基準不符，保持維護狀態。")
PY_COMPARE
}

operation_failure() {
  local status=$?
  trap - ERR
  printf '維護操作 %s 失敗（exit %s）；保留 SAVE 與所有資料。\n' \
    "$COMMAND" "$status" >&2
  if [ "$COMMAND" = activate-target ]; then
    echo '維持維護狀態；修正錯誤後重跑啟用，不要重做還原：' >&2
    printf 'bash %q activate-target' "$SCRIPT_DIR/upgrade-site.sh" >&2
    if [ "${allow_reset:-0}" = 1 ] || \
      [ "${ACTIVATE_RESET_REQUIRED:-0}" = 1 ]; then
      printf ' --allow-domain-reset' >&2
    fi
    printf ' --project-dir %q\n' "$PROJECT_DIR" >&2
  elif [ "$COMMAND" = verify ] && [ "${RESTORE_PURPOSE:-}" = other ]; then
    echo '維持維護狀態；核對 other 啟用結果與 target 後重跑驗證：' >&2
    printf 'bash %q verify --project-dir %q\n' \
      "$SCRIPT_DIR/upgrade-site.sh" "$PROJECT_DIR" >&2
  elif [ "$RECOVERY_ACTION" = rollback ]; then
    printf '恢復原站：bash %q rollback --project-dir %q\n' \
      "$SCRIPT_DIR/upgrade-site.sh" "$PROJECT_DIR" >&2
  else
    printf '恢復原站：bash %q --resume --project-dir %q\n' \
      "$SCRIPT_DIR/backup-before-upgrade.sh" "$PROJECT_DIR" >&2
  fi
  exit "$status"
}
require_maintenance_tools
RECOVERY_ACTION=resume
trap operation_failure ERR

case "$COMMAND" in
  baseline)
    [ "$#" -eq 0 ] || { echo 'baseline 不接受其他參數' >&2; exit 2; }
    capture_baseline
    ;;
  prepare-copy)
    if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
      echo 'prepare-copy 需要完整 image digest 與可選 reset 同意' >&2
      exit 2
    fi
    allow_reset=0
    if [ "$#" -eq 2 ]; then
      [ "$2" = --allow-domain-reset ] || {
        echo '未知 prepare-copy 選項' >&2
        exit 2
      }
      allow_reset=1
    fi
    prepare_copy "$1" "$allow_reset"
    ;;
  activate-target)
    [ "$#" -le 1 ] || { echo 'activate-target 參數無效' >&2; exit 2; }
    allow_reset=0
    if [ "$#" -eq 1 ]; then
      [ "$1" = --allow-domain-reset ] || {
        echo '未知 activate-target 選項' >&2
        exit 2
      }
      allow_reset=1
    fi
    activate_target "$allow_reset"
    ;;
  verify)
    # verify 是新行程，須從持久狀態取回 migration 後不可 resume 的界線。
    recovery_state="$PROJECT_DIR/.inspectflow-upgrade-recovery.env"
    if [ -f "$recovery_state" ] && [ ! -L "$recovery_state" ] && (
      # shellcheck source=/dev/null
      . "$recovery_state" &&
      [ "${RECOVERY_PROJECT:-}" = "$PROJECT_DIR" ] &&
      [ "${RECOVERY_MIGRATION_STARTED:-0}" = 1 ]
    ); then
      RECOVERY_ACTION=rollback
    fi
    [ "$#" -eq 0 ] || { echo 'verify 不接受其他參數' >&2; exit 2; }
    state_path="$(restore_state_path "$PROJECT_DIR")"
    if [ -e "$state_path" ] || [ -L "$state_path" ]; then
      restore_state_load "$state_path"
      export INSPECTFLOW_RESTORE_TARGET INSPECTFLOW_RESTORE_BACKUPS
      export INSPECTFLOW_RESTORE_TEMP INSPECTFLOW_RESTORE_TOOL_IMAGE
      export INSPECTFLOW_SELINUX RESTORE_ALLOW
      if [ "$RESTORE_PURPOSE" != other ]; then
        if [ "$RESTORE_STAGE" = complete ]; then RECOVERY_ACTION=rollback; fi
        load_upgrade_save
      fi
    fi
    verify_runtime normal
    echo '目前 Compose image、執行中 app、mount 與 health 已核對。'
    ;;
  rollback)
    [ "$#" -eq 0 ] || { echo 'rollback 不接受其他參數' >&2; exit 2; }
    state_path="$(restore_state_path "$PROJECT_DIR")"
    if [ ! -f "$state_path" ] || [ -L "$state_path" ]; then
      echo '尚未建立複本，請用 backup-before-upgrade.sh --resume' >&2
      printf 'bash %q --resume --project-dir %q\n' \
        "$SCRIPT_DIR/backup-before-upgrade.sh" "$PROJECT_DIR" >&2
      exit 2
    fi
    restore_state_load "$state_path"
    if [ "$RESTORE_PURPOSE" = other ]; then
      echo '這份狀態是一般還原（other），不是升級複本。' >&2
      echo '依手冊 4.5 接續；不要用升級回切命令：' >&2
      if [ "$RESTORE_STAGE" != complete ]; then
        printf 'bash %q --reuse --project-dir %q\n' \
          "$SCRIPT_DIR/select-restore.sh" "$PROJECT_DIR" >&2
      elif [ "$RESTORE_ACTIVE" = 1 ]; then
        printf 'bash %q verify --project-dir %q\n' \
          "$SCRIPT_DIR/upgrade-site.sh" "$PROJECT_DIR" >&2
      else
        printf 'bash %q activate-target' "$SCRIPT_DIR/upgrade-site.sh" >&2
        if version_needs_new_tool "$BACKUP_VERSION"; then
          printf ' --allow-domain-reset' >&2
        fi
        printf ' --project-dir %q\n' "$PROJECT_DIR" >&2
      fi
      exit 2
    fi
    if [ "$RESTORE_PURPOSE" != upgrade-copy ] || \
      [ "$RESTORE_STAGE" != complete ]; then
      echo '尚未建立完整複本，請用 backup-before-upgrade.sh --resume' >&2
      printf 'bash %q --resume --project-dir %q\n' \
        "$SCRIPT_DIR/backup-before-upgrade.sh" "$PROJECT_DIR" >&2
      exit 2
    fi
    export INSPECTFLOW_RESTORE_TARGET INSPECTFLOW_RESTORE_BACKUPS
    export INSPECTFLOW_RESTORE_TEMP INSPECTFLOW_RESTORE_TOOL_IMAGE
    export INSPECTFLOW_SELINUX RESTORE_ALLOW
    RECOVERY_ACTION=rollback
    rollback_copy
    ;;
  *)
    printf '用法：%s baseline | prepare-copy FULL_REF [--allow-domain-reset]\n' \
      "${0##*/}" >&2
    printf '  activate-target [--allow-domain-reset]\n' >&2
    printf '  verify | rollback\n' >&2
    exit 2
    ;;
esac
