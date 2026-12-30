#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMMAND="${1:-}"
[ -n "$COMMAND" ] || { echo '請指定操作' >&2; exit 2; }
shift
if [ "$COMMAND" = --help ] || [ "$COMMAND" = help ]; then
  printf '用法：%s baseline | prepare-copy FULL_REF [--allow-domain-reset]\n' \
    "${0##*/}"
  printf '  upgrade FULL_REF | activate-target [--allow-domain-reset]\n'
  printf '  verify | rollback [--confirm-return]\n'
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
ROLLBACK_STAGE=

rollback_failure() {
  local status=$?
  trap - ERR
  printf '升級回退在「%s」失敗（exit %s）。' \
    "$ROLLBACK_STAGE" "$status" >&2
  case "$ROLLBACK_STAGE" in
    '載入 SAVE')
      printf '尚未停止服務；請執行 docker compose ps -a。\n' >&2
      docker compose ps -a >&2 || true
      ;;
    '停止目前專案')
      printf '停止狀態未確認；請執行 normal ps -a。\n' >&2
      normal ps -a >&2 || true
      ;;
    '還原部署檔'|'核對 SAVE image')
      printf '服務已停止；保留 target、SAVE 與目前檔案。\n' >&2
      ;;
    '啟動 SAVE image'|'驗證 SAVE 服務')
      printf '已送出啟動；請執行 normal ps -a。\n' >&2
      normal ps -a >&2 || true
      ;;
  esac
  printf '修正原因後重入：bash %q rollback --project-dir %q\n' \
    "$SCRIPT_DIR/upgrade-site.sh" "$PROJECT_DIR" >&2
  exit "$status"
}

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
config_mount_signature() {
  jq -cerS '
    . as $config |
    ["app", "migrate", "initialize"] as $services |
    [$services[] as $service |
      $config.services[$service].volumes[]? |
      {service: $service, type: .type, target: .target,
       source: (if .type == "bind" then .source
         else ($config.volumes[.source].name //
           ($config.name + "_" + .source)) end)}]
    | sort_by([.service, .target])
  '
}
verify_original_layout() {
  local image_ref="$1" overlay="$2" expected actual configured_image
  expected="$(saved_original -f "$overlay" config --format json | \
    config_mount_signature)"
  actual="$(compose_base -f "$overlay" config --format json | \
    config_mount_signature)"
  test "$actual" = "$expected" || {
    echo '升級 override 改變原部署的資料 mount，停止' >&2
    return 1
  }
  configured_image="$(
    compose_base -f "$overlay" config --format json | jq -er \
      '[.services.app.image, .services.migrate.image,
       .services.initialize.image] | unique |
       if length == 1 then .[0] else error("服務 image 不一致") end')"
  test "$configured_image" = "$image_ref"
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
  local image_override
  load_upgrade_save || return 1
  sync_image_ref || return 1
  image_override="$(mktemp "$PROJECT_DIR/.baseline-image.XXXXXXXX")"
  trap 'rm -f "$image_override"' EXIT
  make_image_override "$SAVED_IMAGE_REF" "$image_override"
  saved_original -f "$image_override" run --rm --no-deps -T app \
    python -m app.cli.integrity_report --json > "$PROJECT_DIR/baseline.json"
  chmod 600 "$PROJECT_DIR/baseline.json"
)

prepare_copy() {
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
  docker image inspect "$image_ref" >/dev/null
  override="$PROJECT_DIR/compose.upgrade-image.yaml"
  make_image_override "$image_ref" "$override"
  export INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF="$image_ref"
  export INSPECTFLOW_RESTORE_TOOL_IMAGE="$image_ref"
  if ! verify_layout "$image_ref" compose.restore-layout.yaml \
    compose.upgrade-image.yaml; then
    printf 'upgrade-copy 前置檢查失敗，站台仍停機，migration 未開始。\n' \
      >&2
    printf '修正 Compose 檔後保留同一 state/target，重跑：bash %q \\\n' \
      "$SCRIPT_DIR/upgrade-site.sh" >&2
    printf 'prepare-copy %q' "$image_ref" >&2
    if [ "$allow_reset" -eq 1 ]; then
      printf ' --allow-domain-reset' >&2
    fi
    printf ' --project-dir %q\n' "$PROJECT_DIR" >&2
    return 1
  fi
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
  normal run --rm --no-deps -T app \
    python -m app.cli.integrity_report --json \
    > "$PROJECT_DIR/migrated.json"
  normal up -d --wait --wait-timeout 120
  normal exec -T app python -c '
from urllib.request import urlopen
response = urlopen("http://127.0.0.1:8000/api/v1/version", timeout=10)
assert response.status == 200
'
  normal exec -T app python -m app.cli.integrity_report --json \
    > "$PROJECT_DIR/after.json"
  chmod 600 "$PROJECT_DIR/migrated.json" "$PROJECT_DIR/after.json"
  RESTORE_ACTIVE=1
  restore_state_write "$(restore_state_path "$PROJECT_DIR")"
  echo '複本升級、API 與完整性檢查完成；原資料維持不動。'
}
upgrade_failure() {
  local status=$?
  trap - ERR
  printf '一般升級在「%s」失敗（exit %s）。' \
    "$UPGRADE_STAGE" "$status" >&2
  if [ "$UPGRADE_MIGRATION_STARTED" -eq 1 ]; then
    printf 'migration 已開始；原站保持停機，禁止 backup --resume。\n' >&2
    normal down >&2 || true
    printf '用 SAVE 還原到新 target 並啟動舊 digest：\n' >&2
    printf 'bash %q rollback --project-dir %q\n' \
      "$SCRIPT_DIR/upgrade-site.sh" "$PROJECT_DIR" >&2
  else
    printf 'migration 尚未開始；可用原 digest recovery state 恢復。\n' >&2
    printf 'bash %q --project-dir %q --resume\n' \
      "$SCRIPT_DIR/backup-before-upgrade.sh" "$PROJECT_DIR" >&2
  fi
  normal ps -a >&2 || true
  exit "$status"
}
upgrade_site() {
  local image_ref="$1" override
  if [ -e "$(restore_state_path "$PROJECT_DIR")" ]; then
    echo '已存在還原選擇狀態；一般升級需使用乾淨的原部署' >&2
    return 2
  fi
  if [ -n "${INSPECTFLOW_RESTORE_TARGET:-}" ]; then
    echo '目前 shell 帶有 restore target；請在乾淨 shell 執行一般升級' >&2
    return 2
  fi
  printf '%s\n' "$image_ref" | \
    grep -Eq '^.+@sha256:[0-9a-f]{64}$' || {
      echo '目標 image 必須是完整 digest reference' >&2
      return 2
    }
  load_upgrade_save || return 1
  if version_needs_new_tool "$SAVED_BACKUP_VERSION"; then
    echo '此版本升級必須使用 §5.1 複本流程；一般升級拒絕 domain reset。' >&2
    return 2
  fi
  [ "$image_ref" != "$SAVED_IMAGE_REF" ] || {
    echo '目標 digest 與 SAVE 原 digest 相同，停止升級' >&2
    return 2
  }
  docker image inspect "$image_ref" >/dev/null
  capture_baseline || return 1
  override="$PROJECT_DIR/compose.upgrade-image.yaml"
  make_image_override "$image_ref" "$override"
  verify_original_layout "$image_ref" compose.upgrade-image.yaml
  persist_compose_files compose.upgrade-image.yaml
  unset COMPOSE_FILE
  normal pull
  normal run --rm --no-deps -T app \
    python -m app.cli.validate_deployment_config
  recovery_mark_migration_started \
    "$PROJECT_DIR/.inspectflow-upgrade-recovery.env"
  UPGRADE_MIGRATION_STARTED=1
  UPGRADE_STAGE='套用資料庫 migration'
  trap upgrade_failure ERR
  normal run --rm --no-deps -T migrate
  UPGRADE_STAGE='啟動目標 image'
  normal up -d --wait --wait-timeout 120
  UPGRADE_STAGE='核對執行中 image、mount 與 health'
  verify_runtime normal
  UPGRADE_STAGE='產生升級後完整性報告'
  normal exec -T app python -m app.cli.integrity_report --json \
    > "$PROJECT_DIR/after-upgrade.json"
  chmod 600 "$PROJECT_DIR/after-upgrade.json"
  SAVED_IMAGE_REF="$image_ref"
  sync_image_ref
  trap - ERR
  echo '一般升級、完整 digest、health 與完整性檢查通過。'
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
    echo '此舊版備份需明確允許 domain reset；可加 --allow-domain-reset。' >&2
    return 2
  fi
  export INSPECTFLOW_RESTORE_TARGET INSPECTFLOW_RESTORE_BACKUPS
  export INSPECTFLOW_RESTORE_TEMP INSPECTFLOW_RESTORE_TOOL_IMAGE
  export INSPECTFLOW_SELINUX RESTORE_ALLOW
  override="$PROJECT_DIR/compose.target-image.yaml"
  make_image_override "$image_ref" "$override"
  persist_restore_compose_files \
    compose.restore-layout.yaml compose.target-image.yaml
  unset COMPOSE_FILE
  verify_layout "$image_ref" compose.target-image.yaml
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
  normal exec -T app python -m app.cli.integrity_report --json \
    > "$PROJECT_DIR/after-restore.json"
  chmod 600 "$PROJECT_DIR/after-restore.json"
  RESTORE_ACTIVE=1
  restore_state_write "$(restore_state_path "$PROJECT_DIR")"
  echo '還原 target 已啟用；API 與完整性檢查通過。'
}

rollback_copy() {
  local override expected actual
  ROLLBACK_STAGE='停止目前專案'
  normal down
  ROLLBACK_STAGE='還原部署檔'
  restore_saved_deployment_files
  override="$INSPECTFLOW_RESTORE_TEMP/original-image.yaml"
  write_saved_image_override "$override"
  unset COMPOSE_FILE INSPECTFLOW_IMAGE_TAG
  ROLLBACK_STAGE='核對 SAVE image'
  actual="$(original -f "$override" config --images | sort -u)"
  expected="$SAVED_IMAGE_REF"
  test "$actual" = "$expected"
  ROLLBACK_STAGE='啟動 SAVE image'
  original -f "$override" up -d --wait --wait-timeout 120
  ROLLBACK_STAGE='驗證 SAVE 服務'
  original -f "$override" exec -T app python -c '
from urllib.request import urlopen
response = urlopen("http://127.0.0.1:8000/api/v1/version", timeout=10)
assert response.status == 200
'
  original -f "$override" exec -T app \
    python -m app.cli.integrity_report --json \
    > "$INSPECTFLOW_RESTORE_TEMP/back.json"
  compare_baseline "$INSPECTFLOW_RESTORE_TEMP/back.json"
  RESTORE_ACTIVE=0
  restore_state_write "$(restore_state_path "$PROJECT_DIR")"
}

rollback_return() {
  local override expected actual
  ROLLBACK_STAGE='停止目前專案'
  normal down
  ROLLBACK_STAGE='還原部署檔'
  override="$PROJECT_DIR/compose.rollback-image.yaml"
  make_image_override "$SAVED_IMAGE_REF" "$override"
  export INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF="$SAVED_IMAGE_REF"
  persist_restore_compose_files \
    compose.restore-layout.yaml compose.rollback-image.yaml
  unset COMPOSE_FILE
  ROLLBACK_STAGE='核對 SAVE image'
  actual="$(normal config --images | sort -u)"
  expected="$SAVED_IMAGE_REF"
  test "$actual" = "$expected"
  ROLLBACK_STAGE='啟動 SAVE image'
  normal up -d --wait --wait-timeout 120
  ROLLBACK_STAGE='驗證 SAVE 服務'
  normal exec -T app python -c '
from urllib.request import urlopen
response = urlopen("http://127.0.0.1:8000/api/v1/version", timeout=10)
assert response.status == 200
'
  normal exec -T app python -m app.cli.integrity_report --json \
    > "$INSPECTFLOW_RESTORE_TEMP/back.json"
  compare_baseline "$INSPECTFLOW_RESTORE_TEMP/back.json"
  # 狀態由另一個已載入的 library 函式序列化到 state file。
  # shellcheck disable=SC2034
  RESTORE_ACTIVE=1
  restore_state_write "$(restore_state_path "$PROJECT_DIR")"
}

compare_baseline() {
  local result="$1" keep
  keep='{
    alembic: .alembic.revisions,
    tables,
    photos,
    files: .uploads.file_count,
    bytes: .uploads.total_bytes
  }'
  diff <(jq -S "$keep" "$PROJECT_DIR/baseline.json") \
    <(jq -S "$keep" "$result")
}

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
  upgrade)
    [ "$#" -eq 1 ] || {
      echo 'upgrade 需要單一完整 image digest' >&2
      exit 2
    }
    UPGRADE_MIGRATION_STARTED=0
    UPGRADE_STAGE='檢查升級前置'
    upgrade_site "$1"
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
    [ "$#" -eq 0 ] || { echo 'verify 不接受其他參數' >&2; exit 2; }
    state_path="$(restore_state_path "$PROJECT_DIR")"
    if [ -e "$state_path" ] || [ -L "$state_path" ]; then
      restore_state_load "$state_path"
      export INSPECTFLOW_RESTORE_TARGET INSPECTFLOW_RESTORE_BACKUPS
      export INSPECTFLOW_RESTORE_TEMP INSPECTFLOW_RESTORE_TOOL_IMAGE
      export INSPECTFLOW_SELINUX RESTORE_ALLOW
      load_upgrade_save || exit 1
    fi
    verify_runtime normal
    echo '目前 Compose image、執行中 app、mount 與 health 已核對。'
    ;;
  rollback)
    [ "$#" -le 1 ] || { echo 'rollback 參數無效' >&2; exit 2; }
    confirm_return=0
    if [ "$#" -eq 1 ]; then
      [ "$1" = --confirm-return ] || {
        echo '未知 rollback 選項' >&2
        exit 2
      }
      confirm_return=1
    fi
    ROLLBACK_STAGE='載入 SAVE'
    trap rollback_failure ERR
    load_upgrade_save
    state_path="$(restore_state_path "$PROJECT_DIR")"
    if [ -e "$state_path" ] || [ -L "$state_path" ]; then
      restore_state_load "$state_path"
      export INSPECTFLOW_RESTORE_TARGET INSPECTFLOW_RESTORE_BACKUPS
      export INSPECTFLOW_RESTORE_TEMP INSPECTFLOW_RESTORE_TOOL_IMAGE
      export INSPECTFLOW_SELINUX RESTORE_ALLOW
      load_upgrade_save
      case "$RESTORE_PURPOSE" in
        upgrade-copy) rollback_copy ;;
        upgrade-return) rollback_return ;;
        *) echo '目前 state 不支援升級回退' >&2; exit 2 ;;
      esac
    else
      ROLLBACK_STAGE='停止目前專案'
      normal down
      ROLLBACK_STAGE='選擇升級前備份'
      current_ref="$(normal config --images | sort -u)"
      printf '%s\n' "$current_ref" | \
        grep -Eq '^.+@sha256:[0-9a-f]{64}$' || {
          echo '目前部署不是單一完整 digest，停止回退' >&2
          exit 1
        }
      if [ "$confirm_return" -eq 1 ]; then
        echo '非互動回退已明示；仍需依提示確認 SAVE 名稱。'
        printf '%s\n' "$SAVED_BACKUP_NAME" | \
          bash "$SCRIPT_DIR/select-restore.sh" \
            --project-dir "$PROJECT_DIR" --new \
            --upgrade-return "$current_ref"
      else
        bash "$SCRIPT_DIR/select-restore.sh" \
          --project-dir "$PROJECT_DIR" --new \
          --upgrade-return "$current_ref"
      fi
      restore_state_load "$state_path"
      export INSPECTFLOW_RESTORE_TARGET INSPECTFLOW_RESTORE_BACKUPS
      export INSPECTFLOW_RESTORE_TEMP INSPECTFLOW_RESTORE_TOOL_IMAGE
      export INSPECTFLOW_SELINUX RESTORE_ALLOW
      load_upgrade_save
      [ "$RESTORE_PURPOSE" = upgrade-return ] || {
        echo '新選擇不是 upgrade-return，停止回退' >&2
        exit 1
      }
      rollback_return
    fi
    trap - ERR
    ;;
  *)
    printf '用法：%s baseline | prepare-copy FULL_REF [--allow-domain-reset]\n' \
      "${0##*/}" >&2
    printf '  upgrade FULL_REF | activate-target [--allow-domain-reset]\n' >&2
    printf '  verify | rollback [--confirm-return]\n' >&2
    exit 2
    ;;
esac
