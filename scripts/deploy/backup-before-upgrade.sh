#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$PWD"
ACK_NO_SESSION=0
RESUME=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --project-dir)
      [ "$#" -ge 2 ] || { echo '缺少部署目錄' >&2; exit 2; }
      PROJECT_DIR="$2"
      shift 2
      ;;
    --ack-no-session) ACK_NO_SESSION=1; shift ;;
    --resume) RESUME=1; shift ;;
    --help)
      printf '用法：bash %s [--project-dir DIR] [--ack-no-session]\n' \
        "${0##*/}"
      printf '      [--resume]\n'
      exit 0
      ;;
    *) echo '參數無效' >&2; exit 2 ;;
  esac
done
cd "$PROJECT_DIR"
PROJECT_DIR="$PWD"
# shellcheck source=scripts/deploy/restore-functions.sh
source "$SCRIPT_DIR/restore-functions.sh"

RECOVERY_STATE="$PROJECT_DIR/.inspectflow-upgrade-recovery.env"
if [ "$RESUME" -eq 1 ]; then
  if [ ! -r "$RECOVERY_STATE" ] || [ -L "$RECOVERY_STATE" ]; then
    echo '沒有可重入的復原狀態；先查 docker compose ps -a。' >&2
    docker compose ps -a >&2 || true
    exit 2
  fi
  # 檔案是本工具產生並在此之前檢查的執行期復原狀態。
  # shellcheck source=/dev/null
  . "$RECOVERY_STATE"
  [ "$RECOVERY_PROJECT" = "$PROJECT_DIR" ] || {
    echo '復原狀態的部署目錄不符，停止' >&2; exit 2;
  }
  case "${RECOVERY_MIGRATION_STARTED:-0}" in
    0) ;;
    1)
      echo 'migration 已開始；不得用舊 image 重開原資料。' >&2
      echo '請改執行 rollback。' >&2
      printf 'bash %q rollback --project-dir %q\n' \
        "$SCRIPT_DIR/upgrade-site.sh" "$PROJECT_DIR" >&2
      exit 2
      ;;
    *) echo 'migration 狀態無效，停止恢復' >&2; exit 2 ;;
  esac
  [ -r "$RECOVERY_OVERRIDE" ] || {
    echo '原 image override 不存在；先查 docker compose ps -a。' >&2
    docker compose ps -a >&2 || true
    exit 2
  }
  IFS=: read -r -a RECOVERY_FILES <<< "$RECOVERY_COMPOSE_FILES"
  RESUME_ARGS=()
  CLEAN_COMPOSE_ENV=()
  while IFS= read -r env_name; do
    case "$env_name" in
      COMPOSE_*|INSPECTFLOW_*) CLEAN_COMPOSE_ENV+=(-u "$env_name") ;;
    esac
  done < <(compgen -e)
  for compose_file in "${RECOVERY_FILES[@]}"; do
    [ -r "$compose_file" ] || {
      echo '原 Compose 檔案不可讀；先查 docker compose ps -a。' >&2
      docker compose ps -a >&2 || true
      exit 2
    }
    RESUME_ARGS+=(-f "$compose_file")
  done
  resume_compose() {
    env "${CLEAN_COMPOSE_ENV[@]}" docker compose \
      --project-directory "$PROJECT_DIR" --env-file "$PROJECT_DIR/.env" \
      "${RESUME_ARGS[@]}" -f "$RECOVERY_OVERRIDE" "$@"
  }
  RESUME_IMAGES="$(resume_compose config --images | sort -u)"
  [ "$RESUME_IMAGES" = "$RECOVERY_IMAGE_REF" ] || {
    echo '復原 Compose 未鎖定原 image；先查 docker compose ps -a。' >&2
    docker compose ps -a >&2 || true
    exit 2
  }
  RESUME_SHA="$(sha256sum "$RECOVERY_OVERRIDE" | awk '{print $1}')"
  [ "$RESUME_SHA" = "$RECOVERY_OVERRIDE_SHA" ] || {
    echo '原 image override 雜湊不符；先查 docker compose ps -a。' >&2
    docker compose ps -a >&2 || true
    exit 2
  }
  resume_compose up -d --wait --wait-timeout 120
  resume_compose exec -T app python -c '
from urllib.request import urlopen
response = urlopen("http://127.0.0.1:8000/api/v1/version", timeout=10)
assert response.status == 200
'
  rm -f "$RECOVERY_STATE"
  rm -rf "$(dirname "$RECOVERY_OVERRIDE")"
  echo '原 image 已恢復並通過 API 檢查。'
  exit 0
fi

if [ -z "${TMUX:-}${STY:-}" ] && [ "$ACK_NO_SESSION" -ne 1 ]; then
  printf '沒有 tmux/screen 保護。輸入 continue 確認 SSH 中斷風險：'
  IFS= read -r SESSION_ACK
  [ "$SESSION_ACK" = continue ] || {
    echo '未確認；尚未停止服務。' >&2; exit 2;
  }
fi

set -euo pipefail
  SAVE_RECORD_PATH="${INSPECTFLOW_UPGRADE_SAVE_PATH_FILE:-}"
  if [ -z "$SAVE_RECORD_PATH" ]; then
    SAVE_RECORD_PATH="$HOME/.inspectflow-upgrade-save-path"
  fi
  case "$SAVE_RECORD_PATH" in
    /*) ;;
    *) echo 'SAVE 指標路徑必須是絕對路徑，停止' >&2; exit 1 ;;
  esac
  [ ! -L "$SAVE_RECORD_PATH" ] || {
    echo 'SAVE 指標不得是符號連結，停止備份' >&2; exit 1;
  }
  SAVE_RECORD_PARENT="$(dirname "$SAVE_RECORD_PATH")"
  if ! test -d "$SAVE_RECORD_PARENT" || \
    ! test -w "$SAVE_RECORD_PARENT"; then
    echo 'SAVE 指標所在目錄不存在或不可寫，停止備份' >&2; exit 1;
  fi
  OLD_RECORD=
  if ! test -r .env || ! test -r compose.yaml; then
    echo '找不到 .env 或 compose.yaml，停止備份' >&2; exit 1;
  fi
  test -d config || { echo '找不到 config/，停止備份' >&2; exit 1; }
  if ! find config -print0 | while IFS= read -r -d '' config_path; do
    [ -r "$config_path" ] || exit 1
  done; then
    echo 'config/ 有無法讀取的路徑，停止備份' >&2
    exit 1
  fi
  SAVE_ROOT="${INSPECTFLOW_UPGRADE_SAVE_ROOT:-}"
  if [ -z "$SAVE_ROOT" ]; then
    SAVE_ROOT=/var/lib/inspectflow/config-backups
  fi
  case "$SAVE_ROOT" in
    /*) ;;
    *) echo 'SAVE 根目錄必須是絕對路徑，停止' >&2; exit 1 ;;
  esac
  if [ ! -d "$SAVE_ROOT" ]; then
    SAVE_PARENT="$(dirname "$SAVE_ROOT")"
    if [ -w "$SAVE_PARENT" ]; then
      install -d -m 700 "$SAVE_ROOT"
    else
      sudo install -d -m 700 "$SAVE_ROOT"
    fi
  fi
  if [ ! -w "$SAVE_ROOT" ]; then
    sudo test -w "$SAVE_ROOT" || {
      echo '沒有權限寫入 SAVE 根目錄，停止備份' >&2; exit 1;
    }
  fi
  PROXY_CONFIG_SOURCE="${INSPECTFLOW_NGINX_CONFIG_PATH:-}"
  if [ -z "$PROXY_CONFIG_SOURCE" ]; then
    PROXY_CONFIG_SOURCE=/etc/nginx/conf.d/inspectflow.conf
  fi
  if [ ! -r "$PROXY_CONFIG_SOURCE" ]; then
    sudo test -r "$PROXY_CONFIG_SOURCE" || {
      echo '找不到 Nginx 設定檔，先確認實際 include 路徑' >&2; exit 1;
    }
  fi
  if [ ! -w "$SAVE_ROOT" ] || [ ! -r "$PROXY_CONFIG_SOURCE" ]; then
    sudo -n true || {
      echo '停機前無法確認非互動 sudo；停止備份' >&2; exit 1;
    }
  fi
  PROXY_CONTAINER="${INSPECTFLOW_NGINX_CONTAINER:-}"
  if [ -n "$PROXY_CONTAINER" ]; then
    PROXY_RUNNING="$(docker inspect --format '{{.State.Running}}' \
      "$PROXY_CONTAINER")" || {
      echo '找不到指定的 Nginx 容器，停止備份' >&2; exit 1;
    }
    test "$PROXY_RUNNING" = true || {
      echo '指定的 Nginx 容器未執行，停止備份' >&2; exit 1;
    }
    PROXY_CONFIG_MOUNT="$(docker inspect "$PROXY_CONTAINER" \
      --format '{{json .Mounts}}' | jq -er \
      --arg source "$PROXY_CONFIG_SOURCE" \
      '[.[] | select(.Type == "bind" and
        .Destination == "/etc/nginx/conf.d/inspectflow.conf" and
        .Source == $source)] | length')" || {
      echo '指定容器未掛載這份 Nginx 設定，停止備份' >&2; exit 1;
    }
    test "$PROXY_CONFIG_MOUNT" = 1 || {
      echo '指定容器未掛載這份 Nginx 設定，停止備份' >&2; exit 1;
    }
    docker exec "$PROXY_CONTAINER" nginx -t || {
      echo '指定 Nginx 容器的設定檢查失敗，停止備份' >&2; exit 1;
    }
  elif command -v nginx >/dev/null 2>&1; then
    sudo nginx -t || { echo 'Nginx 設定檢查失敗，停止備份' >&2; exit 1; }
  else
    docker run --rm \
      -v "$PROXY_CONFIG_SOURCE:/etc/nginx/conf.d/inspectflow.conf:ro" \
      nginx:alpine nginx -t || {
        echo '隔離 Nginx 設定檢查失敗，停止備份' >&2; exit 1;
      }
  fi
  COMPOSE_FILE_SOURCE="${COMPOSE_FILE:-}"
  if [ -z "$COMPOSE_FILE_SOURCE" ]; then
    COMPOSE_FILE_SOURCE="$(sed -n 's/^COMPOSE_FILE=//p' .env | tail -n 1)"
  fi
  if [ -n "$COMPOSE_FILE_SOURCE" ]; then
    IFS=: read -r -a COMPOSE_FILES <<< "$COMPOSE_FILE_SOURCE"
  else
    COMPOSE_FILES=(compose.yaml)
    if [ -f compose.override.yaml ]; then
      COMPOSE_FILES+=(compose.override.yaml)
    fi
  fi
  COMPOSE_ARGS=()
  for compose_file in "${COMPOSE_FILES[@]}"; do
    test -r "$compose_file" || {
      echo 'Compose 檔案清單含不可讀檔案，停止備份' >&2; exit 1;
    }
    COMPOSE_ARGS+=(-f "$compose_file")
  done
  compose_base() { docker compose "${COMPOSE_ARGS[@]}" "$@"; }
  compose_mount_plan() {
    local compose_function="$1"
    "$compose_function" config --format json | jq -cerS '
      {
        app_data: [.services.app.volumes[]? | select(.target == "/data")
          | {type, source}],
        migrate_data: [
          .services.migrate.volumes[]?
          | select(.target == "/data") | {type, source}
        ],
        initialize_data: [.services.initialize.volumes[]?
          | select(.target == "/data") | {type, source}],
        app_uploads: [.services.app.volumes[]?
          | select(.target == "/uploads") | {type, source}]
      }
      | if (.app_data | length) == 1 and
           (.migrate_data | length) == 1 and
           (.initialize_data | length) == 1 and
           (.app_uploads | length) == 1 and
           .app_data == .migrate_data and
           .app_data == .initialize_data
        then . else error("app/migrate/initialize mount 不一致") end'
  }
  BASE_MOUNT_PLAN="$(compose_mount_plan compose_base)"
  CONFIGURED_IMAGE_REF="$(compose_base config --format json | jq -er \
    '[.services.app.image, .services.migrate.image, .services.initialize.image]
     | unique | if length == 1 then .[0] else error("服務 image 不一致") end')"
  RUNNING_APP_CONTAINER="$(compose_base ps -q app)"
  test -n "$RUNNING_APP_CONTAINER" || {
    echo 'app 沒有執行中的容器，停止備份' >&2; exit 1;
  }
  RUNNING_APP_IMAGE_ID="$(docker inspect --format '{{.Image}}' \
    "$RUNNING_APP_CONTAINER")"
  CONFIGURED_APP_MOUNTS="$(compose_base config --format json | jq -cerS '
    . as $config |
    [.services.app.volumes[]? | . as $mount |
      {type: $mount.type, target: $mount.target,
       source: (if $mount.type == "bind" then $mount.source
         else ($config.volumes[$mount.source].name //
           (if ($config.volumes[$mount.source].external // false)
             then $mount.source else ($config.name + "_" + $mount.source)
            end)) end)}] | sort_by(.target)')"
  DOCKER_HOST_MOUNT_PREFIX="$(docker_desktop_bind_prefix)" || {
    echo '無法確認 Docker Desktop bind 路徑格式，停止備份' >&2
    exit 1
  }
  RUNNING_APP_MOUNTS="$(docker inspect "$RUNNING_APP_CONTAINER" \
    --format '{{json .Mounts}}' | jq -cerS \
    --arg prefix "$DOCKER_HOST_MOUNT_PREFIX" \
    '[.[] | {type: .Type, target: .Destination,
      source: (if .Type == "bind" then
        (if ($prefix != "" and (.Source | startswith($prefix + "/")))
         then (.Source | ltrimstr($prefix)) else .Source end)
        else .Name end)}] | sort_by(.target)')"
  CONFIGURED_BACKUP_ROOT="$(compose_base config --format json | jq -er '
    [.services.app.volumes[]?
      | select(.target == "/backups" and .type == "bind") | .source]
    | if length == 1 and (.[0] | startswith("/")) then .[0]
      else error("app 必須有唯一的 /backups 主機 bind mount") end')"
  test -d "$CONFIGURED_BACKUP_ROOT" || {
    echo 'Compose 的 /backups 主機目錄不存在，停止備份' >&2; exit 1;
  }
  test "$RUNNING_APP_MOUNTS" = "$CONFIGURED_APP_MOUNTS" || {
    echo '執行中 app 的 mount type/target 與 Compose 設定不符，停止備份' >&2
    exit 1
  }
  CONFIGURED_IMAGE_ID="$(docker image inspect "$CONFIGURED_IMAGE_REF" \
    --format '{{.Id}}')"
  if [ "$RUNNING_APP_IMAGE_ID" != "$CONFIGURED_IMAGE_ID" ]; then
    echo '執行中的 app image 與 app/migrate/initialize 設定不同，停止備份' >&2
    exit 1
  fi
  UPGRADE_IMAGE_REF="$(docker image inspect "$RUNNING_APP_IMAGE_ID" \
    --format '{{index .RepoDigests 0}}')"
  printf '%s\n' "$UPGRADE_IMAGE_REF" | \
    grep -Eq '^.+@sha256:[0-9a-f]{64}$' || {
      echo '目前 image 沒有可用的完整 digest，停止備份' >&2; exit 1;
    }
  SERVICE_MAY_BE_STOPPED=0
  SAVE_POINTER_TMP=
  SAVE=
  SAVE_NEEDS_SUDO=0
  SAVE_COMPLETE=0
  RECOVERY_DIR=
  RECOVERY_KEEP=0
  restore_before_upgrade_exit() {
    local EXIT_STATUS=$?
    trap - EXIT
    if [ -n "${SAVE_POINTER_TMP:-}" ] && [ -e "$SAVE_POINTER_TMP" ]; then
      rm -f "$SAVE_POINTER_TMP"
    fi
    if [ "$EXIT_STATUS" -ne 0 ] && [ "$SERVICE_MAY_BE_STOPPED" -eq 1 ]; then
      printf '4.2 失敗（exit %s）：站台目前停機，資料未改；以原 digest 嘗試恢復。\n' \
        "$EXIT_STATUS" >&2
      if recovery_compose up -d --wait --wait-timeout 120 && \
        recovery_compose exec -T app python -c '
from urllib.request import urlopen
response = urlopen("http://127.0.0.1:8000/api/v1/version", timeout=10)
assert response.status == 200
'; then
        echo '原 image 的 app/migrate/initialize 已鎖定；health 與 API 檢查通過。' >&2
      else
        echo '站台健康未確認；保留復原狀態與原 digest override。' >&2
        printf '重新連線後執行：bash %q --project-dir %q --resume\n' \
          "$SCRIPT_DIR/backup-before-upgrade.sh" "$PROJECT_DIR" >&2
        RECOVERY_KEEP=1
      fi
    fi
    if [ "$SAVE_COMPLETE" -ne 1 ] && [ -n "${SAVE:-}" ]; then
      if [ "$SAVE_NEEDS_SUDO" -eq 1 ]; then
        sudo -n rm -rf "$SAVE" || true
      else
        rm -rf "$SAVE" || true
      fi
    fi
    if [ "$EXIT_STATUS" -ne 0 ] && [ "$RECOVERY_KEEP" -eq 0 ]; then
      rm -f "$RECOVERY_STATE"
    fi
    if [ "$EXIT_STATUS" -eq 0 ] && [ "$SAVE_COMPLETE" -eq 1 ]; then
      RECOVERY_KEEP=1
    fi
    if [ -n "${RECOVERY_DIR:-}" ] && [ "$RECOVERY_KEEP" -eq 0 ]; then
      rm -rf "$RECOVERY_DIR"
    fi
    exit "$EXIT_STATUS"
  }
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
  trap restore_before_upgrade_exit EXIT
  RECOVERY_BASE="$SAVE_ROOT"
  if [ ! -w "$RECOVERY_BASE" ]; then
    RECOVERY_BASE="${TMPDIR:-/tmp}"
  fi
  if ! test -d "$RECOVERY_BASE" || ! test -w "$RECOVERY_BASE"; then
    echo '找不到可寫的臨時目錄，停止備份' >&2; exit 1;
  fi
  RECOVERY_DIR="$(mktemp -d "$RECOVERY_BASE/.inspectflow-recovery.XXXXXXXX")"
  RECOVERY_OVERRIDE="$RECOVERY_DIR/compose.original-image.yaml"
  {
    printf 'services:\n'
    for service in app migrate initialize; do
      printf '  %s:\n    image: %s\n' "$service" "$UPGRADE_IMAGE_REF"
    done
  } > "$RECOVERY_OVERRIDE"
  chmod 600 "$RECOVERY_OVERRIDE"
  recovery_compose() {
    local -a recovery_args=("${COMPOSE_ARGS[@]}" -f "$RECOVERY_OVERRIDE")
    docker compose "${recovery_args[@]}" "$@"
  }
  RECOVERY_MOUNT_PLAN="$(compose_mount_plan recovery_compose)"
  test "$RECOVERY_MOUNT_PLAN" = "$BASE_MOUNT_PLAN" || {
    echo '原 digest recovery override 改變服務資料 mount，停止備份' >&2
    exit 1
  }
  RECOVERY_CONFIGURED_REF="$(recovery_compose config --format json | jq -er \
    '[.services.app.image, .services.migrate.image, .services.initialize.image]
     | unique | if length == 1 then .[0] else error("服務 image 不一致") end')"
  test "$RECOVERY_CONFIGURED_REF" = "$UPGRADE_IMAGE_REF" || {
    echo '恢復 override 未把三個服務都鎖到原 digest，停止備份' >&2; exit 1;
  }

  SAVE_STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
  if [ -w "$SAVE_ROOT" ]; then
    SAVE="$(mktemp -d "$SAVE_ROOT/inspectflow-$SAVE_STAMP.XXXXXXXX")"
    SAVE_NEEDS_SUDO=0
    install -m 600 .env "$SAVE/.env"
    install -m 600 compose.yaml "$SAVE/compose.yaml"
    cp -a config "$SAVE/config"
    if [ -r "$PROXY_CONFIG_SOURCE" ]; then
      install -m 600 "$PROXY_CONFIG_SOURCE" "$SAVE/proxy.conf"
    else
      # sudo 僅用來讀受限來源。
      # SAVE 目的地由目前維護者建立且可寫。
      # shellcheck disable=SC2024
      sudo -n cat "$PROXY_CONFIG_SOURCE" > "$SAVE/proxy.conf"
      chmod 600 "$SAVE/proxy.conf"
    fi
  else
    SAVE="$(sudo -n mktemp -d \
      "$SAVE_ROOT/inspectflow-$SAVE_STAMP.XXXXXXXX")"
    SAVE_NEEDS_SUDO=1
    sudo -n chmod 700 "$SAVE"
    sudo -n install -m 600 .env "$SAVE/.env"
    sudo -n install -m 600 compose.yaml "$SAVE/compose.yaml"
    sudo -n cp -a config "$SAVE/config"
    sudo -n install -m 600 "$PROXY_CONFIG_SOURCE" "$SAVE/proxy.conf"
  fi
  save_exec() {
    if [ "$SAVE_NEEDS_SUDO" -eq 1 ]; then
      sudo -n "$@"
    else
      "$@"
    fi
  }
  DEPLOY_SCRIPTS=(
    restore-functions.sh
    backup-before-upgrade.sh
    select-restore.sh
    return-to-old-site.sh
    upgrade-site.sh
  )
  save_exec install -d -m 700 "$SAVE/scripts/deploy"
  for deploy_script in "${DEPLOY_SCRIPTS[@]}"; do
    source_script="$SCRIPT_DIR/$deploy_script"
    saved_script="$SAVE/scripts/deploy/$deploy_script"
    if [ ! -f "$source_script" ] || [ -L "$source_script" ] || \
      [ ! -r "$source_script" ]; then
      echo "deploy script 不是可讀的一般檔案：$deploy_script" >&2
      exit 1
    fi
    save_exec install -m 600 "$source_script" "$saved_script"
    if ! save_run "$saved_script" cmp -s "$source_script" "$saved_script"; then
      echo "SAVE deploy script 內容核對失敗：$deploy_script" >&2
      exit 1
    fi
  done
  save_exec install -d -m 700 "$SAVE/compose-files"
  COMPOSE_FILE_MAP_TMP="$RECOVERY_DIR/compose-files.list"
  : > "$COMPOSE_FILE_MAP_TMP"
  COMPOSE_INDEX=0
  for compose_file in "${COMPOSE_FILES[@]}"; do
    COMPOSE_COPY_NAME="$(printf '%03d.yaml' "$COMPOSE_INDEX")"
    save_exec cp -p "$compose_file" "$SAVE/compose-files/$COMPOSE_COPY_NAME"
    printf '%s\t%s\n' "$compose_file" "compose-files/$COMPOSE_COPY_NAME" \
      >> "$COMPOSE_FILE_MAP_TMP"
    COMPOSE_INDEX=$((COMPOSE_INDEX + 1))
  done
  save_exec install -m 600 "$COMPOSE_FILE_MAP_TMP" \
    "$SAVE/upgrade-compose-files"

  RECOVERY_STATE_TMP="$(mktemp "$RECOVERY_STATE.tmp.XXXXXXXX")"
  ( umask 077
    printf 'RECOVERY_PROJECT=%q\n' "$PROJECT_DIR"
    printf 'RECOVERY_OVERRIDE=%q\n' "$RECOVERY_OVERRIDE"
    printf 'RECOVERY_IMAGE_REF=%q\n' "$UPGRADE_IMAGE_REF"
    printf 'RECOVERY_OVERRIDE_SHA=%q\n' \
      "$(sha256sum "$RECOVERY_OVERRIDE" | awk '{print $1}')"
    printf 'RECOVERY_COMPOSE_FILES=%q\n' \
      "$(IFS=:; printf '%s' "${COMPOSE_FILES[*]}")"
    printf 'RECOVERY_MIGRATION_STARTED=0\n'
  ) > "$RECOVERY_STATE_TMP"
  chmod 600 "$RECOVERY_STATE_TMP"
  mv -f "$RECOVERY_STATE_TMP" "$RECOVERY_STATE"
  REF="$UPGRADE_IMAGE_REF"
  SERVICE_MAY_BE_STOPPED=1
  recovery_compose down
  BACKUP_META="$(recovery_compose run --rm --no-deps -T app \
    python -m app.cli.backup --output /backups --keep-forever \
    --image "${REF%@*}" --image-digest "${REF#*@}" --json | \
    python3 -c '
import json, sys
manifest = json.load(sys.stdin)
print(manifest["name"])
print(manifest["app"]["version"])
')"
  BACKUP_NAME="$(printf '%s\n' "$BACKUP_META" | sed -n '1p')"
  BACKUP_VERSION="$(printf '%s\n' "$BACKUP_META" | sed -n '2p')"
  case "$BACKUP_NAME" in
    inspectflow-backup-????????T??????Z-keep) ;;
    *) echo '備份名稱無效，停止' >&2; exit 1 ;;
  esac
  test -n "$BACKUP_VERSION"

  # 參數展開由受控 child shell 執行，
  # 不讓 ShellCheck 將它當成 Bash 展開。
  # shellcheck disable=SC2016
  save_exec sh -c '
    umask 077
    printf "%s\n" "$1" > "$2/upgrade-backup-name"
    printf "%s\n" "$3" > "$2/upgrade-backup-version"
    printf "%s\n" "$4" > "$2/upgrade-image-ref"
    printf "%s\n" "$5" > "$2/upgrade-proxy-config-path"
    printf "%s\n" "$6" > "$2/upgrade-backup-root"
  ' sh "$BACKUP_NAME" "$SAVE" "$BACKUP_VERSION" "$UPGRADE_IMAGE_REF" \
    "$PROXY_CONFIG_SOURCE" "$CONFIGURED_BACKUP_ROOT"
  # checksum 清單由 child shell 執行；
  # 保留單引號避免 parent 展開。
  # shellcheck disable=SC2016
  save_exec sh -c 'set -eu
    cd "$1"
    {
      sha256sum .env compose.yaml proxy.conf upgrade-backup-name \
        upgrade-backup-version upgrade-image-ref upgrade-proxy-config-path \
        upgrade-backup-root upgrade-compose-files \
        scripts/deploy/restore-functions.sh \
        scripts/deploy/backup-before-upgrade.sh \
        scripts/deploy/select-restore.sh \
        scripts/deploy/return-to-old-site.sh scripts/deploy/upgrade-site.sh
      find config compose-files -type f -print0 | sort -z | xargs -0 sha256sum
    } > SHA256SUMS
  ' sh "$SAVE"
  save_exec chmod 600 "$SAVE/SHA256SUMS"
  SAVE_POINTER_TMP="$(mktemp "${SAVE_RECORD_PATH}.tmp.XXXXXX")"
  ( umask 077; printf '%s\n' "$SAVE" > "$SAVE_POINTER_TMP" )
  chmod 600 "$SAVE_POINTER_TMP"
  if [ -e "$SAVE_RECORD_PATH" ]; then
    OLD_RECORD="$(mktemp \
      "${SAVE_RECORD_PATH}.previous.$(date -u +%Y%m%dT%H%M%SZ).XXXXXX")"
    rm -f "$OLD_RECORD"
    if ! mv "$SAVE_RECORD_PATH" "$OLD_RECORD"; then
      echo '無法封存舊 SAVE 指標；原指標未更動' >&2
      exit 1
    fi
  fi
  if ! mv "$SAVE_POINTER_TMP" "$SAVE_RECORD_PATH"; then
    if [ -n "$OLD_RECORD" ]; then
      mv "$OLD_RECORD" "$SAVE_RECORD_PATH" || true
    fi
    echo '無法原子更新 SAVE 指標；已嘗試還原原指標' >&2
    exit 1
  fi
  SAVE_POINTER_TMP=
  SAVE_COMPLETE=1
  printf '升級前備份已保留：%s（v%s）\n' \
    "$BACKUP_NAME" "$BACKUP_VERSION"
  printf '站台維持停機；下一步：bash %q --project-dir %q --new\n' \
    "$SCRIPT_DIR/select-restore.sh" "$PROJECT_DIR"
  printf '取消升級可恢復原站：bash %q --project-dir %q --resume\n' \
    "$SCRIPT_DIR/backup-before-upgrade.sh" "$PROJECT_DIR"
