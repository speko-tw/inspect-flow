( set -euo pipefail
  SAVE_RECORD_PATH="${INSPECTFLOW_UPGRADE_SAVE_PATH_FILE:-$HOME/.inspectflow-upgrade-save-path}"
  case "$SAVE_RECORD_PATH" in
    /*) ;;
    *) echo 'SAVE 指標路徑必須是絕對路徑，停止' >&2; exit 1 ;;
  esac
  SAVE_RECORD_PARENT="$(dirname "$SAVE_RECORD_PATH")"
  test -d "$SAVE_RECORD_PARENT" && test -w "$SAVE_RECORD_PARENT" || {
    echo 'SAVE 指標所在目錄不存在或不可寫，停止備份' >&2; exit 1;
  }
  if [ -e "$SAVE_RECORD_PATH" ] || [ -L "$SAVE_RECORD_PATH" ]; then
    OLD_RECORD="$(mktemp "${SAVE_RECORD_PATH}.previous.$(date -u +%Y%m%dT%H%M%SZ).XXXXXX")"
    if ! mv -f "$SAVE_RECORD_PATH" "$OLD_RECORD"; then
      rm -f "$OLD_RECORD"
      echo '無法保留舊 SAVE 指標，停止備份' >&2
      exit 1
    fi
  fi
  test -r .env && test -r compose.yaml || {
    echo '找不到 .env 或 compose.yaml，停止備份' >&2; exit 1;
  }
  test -d config || { echo '找不到 config/，停止備份' >&2; exit 1; }
  if ! find config -print0 | while IFS= read -r -d '' config_path; do
    [ -r "$config_path" ] || exit 1
  done; then
    echo 'config/ 有無法讀取的路徑，停止備份' >&2
    exit 1
  fi
  SAVE_ROOT="${INSPECTFLOW_UPGRADE_SAVE_ROOT:-/var/lib/inspectflow/config-backups}"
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
  PROXY_CONFIG_SOURCE="${INSPECTFLOW_NGINX_CONFIG_PATH:-/etc/nginx/conf.d/inspectflow.conf}"
  if [ ! -r "$PROXY_CONFIG_SOURCE" ]; then
    sudo test -r "$PROXY_CONFIG_SOURCE" || {
      echo '找不到 Nginx 設定檔，先確認實際 include 路徑' >&2; exit 1;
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
        migrate_data: [.services.migrate.volumes[]? | select(.target == "/data")
          | {type, source}],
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
  RUNNING_APP_MOUNTS="$(docker inspect "$RUNNING_APP_CONTAINER" \
    --format '{{json .Mounts}}' | jq -cerS \
    '[.[] | {type: .Type, target: .Destination,
      source: (if .Type == "bind" then .Source else .Name end)}]
      | sort_by(.target)')"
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
        recovery_compose exec -T app python -c \
          'from urllib.request import urlopen; r=urlopen("http://127.0.0.1:8000/api/v1/version", timeout=10); assert r.status == 200'; then
        echo '原 image 的 app/migrate/initialize 已鎖定；health 與 API 檢查通過。' >&2
      else
        echo '站台仍未確認健康；保留原 digest override。依序執行：' >&2
        printf 'docker compose' >&2
        for compose_file in "${COMPOSE_FILES[@]}"; do
          printf ' -f %q' "$compose_file" >&2
        done
        printf ' -f %q up -d --wait --wait-timeout 120\n' \
          "$RECOVERY_OVERRIDE" >&2
        printf 'docker compose' >&2
        for compose_file in "${COMPOSE_FILES[@]}"; do
          printf ' -f %q' "$compose_file" >&2
        done
        printf ' -f %q exec -T app python -c %q\n' \
          "$RECOVERY_OVERRIDE" \
          'from urllib.request import urlopen; r=urlopen("http://127.0.0.1:8000/api/v1/version", timeout=10); assert r.status == 200' >&2
        RECOVERY_KEEP=1
      fi
    fi
    if [ -n "${RECOVERY_DIR:-}" ] && [ "$RECOVERY_KEEP" -eq 0 ]; then
      rm -rf "$RECOVERY_DIR"
    fi
    exit "$EXIT_STATUS"
  }
  trap restore_before_upgrade_exit EXIT
  RECOVERY_BASE="$SAVE_ROOT"
  if [ ! -w "$RECOVERY_BASE" ]; then
    RECOVERY_BASE="${TMPDIR:-/tmp}"
  fi
  test -d "$RECOVERY_BASE" && test -w "$RECOVERY_BASE" || {
    echo '找不到可寫的臨時目錄，停止備份' >&2; exit 1;
  }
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

  SAVE_STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
  if [ -w "$SAVE_ROOT" ]; then
    SAVE="$(mktemp -d "$SAVE_ROOT/inspectflow-$SAVE_STAMP.XXXXXXXX")"
    SAVE_NEEDS_SUDO=0
    install -m 600 .env "$SAVE/.env"
    install -m 600 compose.yaml "$SAVE/compose.yaml"
    cp -a config "$SAVE/config"
    install -m 600 "$PROXY_CONFIG_SOURCE" "$SAVE/proxy.conf"
  else
    SAVE="$(sudo mktemp -d "$SAVE_ROOT/inspectflow-$SAVE_STAMP.XXXXXXXX")"
    SAVE_NEEDS_SUDO=1
    sudo chmod 700 "$SAVE"
    sudo install -m 600 .env "$SAVE/.env"
    sudo install -m 600 compose.yaml "$SAVE/compose.yaml"
    sudo cp -a config "$SAVE/config"
    sudo install -m 600 "$PROXY_CONFIG_SOURCE" "$SAVE/proxy.conf"
  fi
  save_exec() {
    if [ "$SAVE_NEEDS_SUDO" -eq 1 ]; then sudo "$@"; else "$@"; fi
  }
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
  save_exec sh -c '
    umask 077
    printf "%s\n" "$1" > "$2/upgrade-backup-name"
    printf "%s\n" "$3" > "$2/upgrade-backup-version"
    printf "%s\n" "$4" > "$2/upgrade-image-ref"
    printf "%s\n" "$5" > "$2/upgrade-proxy-config-path"
    printf "%s\n" "$6" > "$2/upgrade-backup-root"
  ' sh "$BACKUP_NAME" "$SAVE" "$BACKUP_VERSION" "$UPGRADE_IMAGE_REF" \
    "$PROXY_CONFIG_SOURCE" "$CONFIGURED_BACKUP_ROOT"
  save_exec sh -c 'cd "$1" && {
    sha256sum .env compose.yaml proxy.conf upgrade-backup-name \
      upgrade-backup-version upgrade-image-ref upgrade-proxy-config-path \
      upgrade-backup-root upgrade-compose-files
    find config compose-files -type f -print0 | sort -z | xargs -0 sha256sum
  } > SHA256SUMS' sh "$SAVE"
  save_exec chmod 600 "$SAVE/SHA256SUMS"
  SAVE_POINTER_TMP="$(mktemp "${SAVE_RECORD_PATH}.tmp.XXXXXX")"
  ( umask 077; printf '%s\n' "$SAVE" > "$SAVE_POINTER_TMP" )
  mv -f "$SAVE_POINTER_TMP" "$SAVE_RECORD_PATH"
  SAVE_POINTER_TMP=
  printf '升級前備份已保留：%s（v%s）\n' \
    "$BACKUP_NAME" "$BACKUP_VERSION"
)
