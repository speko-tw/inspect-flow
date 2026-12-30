#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/deploy/restore-functions.sh
source "$SCRIPT_DIR/restore-functions.sh"

PROJECT_DIR="$PWD"
MODE=
RESTORE_PURPOSE_DEFAULT=
RESTORE_TOOL_IMAGE_OVERRIDE=
while [ "$#" -gt 0 ]; do
  case "$1" in
    --project-dir)
      [ "$#" -ge 2 ] || { echo '缺少部署目錄' >&2; exit 2; }
      PROJECT_DIR="$2"
      shift 2
      ;;
    --new)
      [ -z "$MODE" ] || { echo 'new/reuse 只能擇一' >&2; exit 2; }
      MODE=new
      shift
      ;;
    --reuse)
      [ -z "$MODE" ] || { echo 'new/reuse 只能擇一' >&2; exit 2; }
      MODE=reuse
      shift
      ;;
    --upgrade-copy|--upgrade-return)
      [ "$#" -ge 2 ] || { echo '缺少完整 image digest' >&2; exit 2; }
      [ -z "$RESTORE_PURPOSE_DEFAULT" ] || {
        echo '升級用途只能指定一種' >&2; exit 2;
      }
      RESTORE_PURPOSE_DEFAULT="${1#--}"
      RESTORE_TOOL_IMAGE_OVERRIDE="$2"
      shift 2
      ;;
    --help)
      printf '用法：bash %s [--project-dir DIR] [--new|--reuse]\n' \
        "${0##*/}"
      printf '  --upgrade-copy FULL_REF | --upgrade-return FULL_REF\n'
      exit 0
      ;;
    *) echo '參數無效' >&2; exit 2 ;;
  esac
done
if [ -n "$RESTORE_PURPOSE_DEFAULT" ] && [ "$MODE" = reuse ]; then
  echo '升級用途只能搭配 new' >&2
  exit 2
fi
cd "$PROJECT_DIR"
PROJECT_DIR="$PWD"
STATE_PATH="$(restore_state_path "$PROJECT_DIR")"
if [ -e "$STATE_PATH" ] || [ -L "$STATE_PATH" ]; then
  if [ -z "$MODE" ]; then
    printf '固定狀態已存在：沿用 reuse，或保留舊 target\n'
    printf '並建立 new？[reuse/new] '
    IFS= read -r MODE
  fi
else
  [ "$MODE" != reuse ] || {
    echo '沒有可沿用的固定狀態' >&2
    exit 1
  }
  MODE=new
fi
case "$MODE" in
  new|reuse) ;;
  *) echo '請明確選 reuse 或 new' >&2; exit 2 ;;
esac
if [ -n "$RESTORE_PURPOSE_DEFAULT" ]; then
  load_upgrade_save
fi

write_layout_file() {
  local target="$1" content="$2" temp
  temp="$(mktemp "$PROJECT_DIR/.restore-layout.XXXXXXXX")" || return 1
  printf '%s\n' "$content" > "$temp" || { rm -f "$temp"; return 1; }
  chmod 600 "$temp" || { rm -f "$temp"; return 1; }
  if [ -e "$target" ] || [ -L "$target" ]; then
    if [ -L "$target" ] || ! cmp -s "$temp" "$target"; then
      rm -f "$temp"
      echo "Compose 維護檔與腳本預期不同：$target" >&2
      return 1
    fi
    rm -f "$temp"
  else
    mv -f "$temp" "$target" || { rm -f "$temp"; return 1; }
  fi
}
write_restore_layout() {
  local layout maintenance_yaml
  layout="$(
    printf '%s\n' \
      '# compose.restore-layout.yaml: persistent data and upload target' \
      'services:' '  migrate:' '    volumes:'
    # YAML 插值必須留給 Compose，而不是由這個 shell 展開。
    # shellcheck disable=SC2016
    printf '      - "%s%s"\n' \
      '${INSPECTFLOW_RESTORE_TARGET:?設定新target}/data:/data' \
      '${INSPECTFLOW_SELINUX:-}'
    printf '%s\n' '  initialize:' '    volumes:'
    # YAML 插值必須留給 Compose，而不是由這個 shell 展開。
    # shellcheck disable=SC2016
    printf '      - "%s%s"\n' \
      '${INSPECTFLOW_RESTORE_TARGET:?設定新target}/data:/data' \
      '${INSPECTFLOW_SELINUX:-}'
    printf '%s\n' '  app:' '    volumes:'
    # YAML 插值必須留給 Compose，而不是由這個 shell 展開。
    # shellcheck disable=SC2016
    printf '      - "%s%s"\n' \
      '${INSPECTFLOW_RESTORE_TARGET:?設定新target}/data:/data' \
      '${INSPECTFLOW_SELINUX:-}'
    # YAML 插值必須留給 Compose，而不是由這個 shell 展開。
    # shellcheck disable=SC2016
    printf '      - "%s%s"\n' \
      '${INSPECTFLOW_RESTORE_TARGET:?設定新target}/uploads:/uploads' \
      '${INSPECTFLOW_SELINUX:-}'
  )"
  # Compose YAML 保留 interpolation，由 Compose 在執行時解析。
  # shellcheck disable=SC2016
  maintenance_yaml='# offline restore container only
services:
  app:
    image: "${INSPECTFLOW_RESTORE_TOOL_IMAGE:?設定工具image完整digest}"
    user: "0:0"
    pid: host
    cap_add:
      - SYS_PTRACE
      - DAC_OVERRIDE
      - CHOWN
      - FOWNER
    security_opt:
      - apparmor=unconfined
      - label=disable
    environment:
      TMPDIR: /restore-tmp
    volumes:
      - "${INSPECTFLOW_RESTORE_TARGET:?設定新target}:/restore-target"
      - "${INSPECTFLOW_RESTORE_TEMP:?設定專用temp}:/restore-tmp"
      - "${INSPECTFLOW_RESTORE_BACKUPS:?設定備份根目錄}:/backups:ro"'
  write_layout_file "$PROJECT_DIR/compose.restore-layout.yaml" "$layout" || \
    return 1
  write_layout_file "$PROJECT_DIR/compose.restore-maintenance.yaml" \
    "$maintenance_yaml"
}
restore_cli() {
  local confirm="${1:-}"
  local -a args=()
  args=(--backup "/backups/$NAME"
    --current-image-ref "$INSPECTFLOW_RESTORE_TOOL_IMAGE"
    --database /restore-target/data/inspectflow.db
    --uploads /restore-target/uploads
    --runtime-owner 999:999 --record-dir /restore-tmp/records)
  [ -z "$RESTORE_ALLOW" ] || args+=("$RESTORE_ALLOW")
  [ "$confirm" != confirm ] || args+=(--confirm)
  maintenance run --rm --no-deps -T app python -m app.cli.restore \
    "${args[@]}"
}
restore_selected() {
  local marker_state original_image_id original_image_ref
  restore_state_load "$STATE_PATH"
  export INSPECTFLOW_RESTORE_TARGET INSPECTFLOW_RESTORE_TEMP
  export INSPECTFLOW_RESTORE_BACKUPS INSPECTFLOW_RESTORE_TOOL_IMAGE
  export INSPECTFLOW_SELINUX RESTORE_ALLOW
  write_restore_layout
  if [ "$RESTORE_STAGE" = complete ]; then
    echo '這份備份已完成還原；沿用既有 target，不重跑。'
    return 0
  fi
  if [ "$RESTORE_STAGE" = selected ]; then
    restore_state_require_empty_target
    marker_state="$(restore_marker_state \
      "$INSPECTFLOW_RESTORE_TARGET/data" '.restore-in-progress.json')"
    [ "$marker_state" = absent ] || {
      echo 'target 有未完成的還原標記；停止並保留 target' >&2
      return 1
    }
    echo '執行唯讀檢查；通過後才開始還原。'
    restore_cli
    if [ "$RESTORE_PURPOSE" = other ]; then
      original_image_id="$(original images -q app)"
      if [ -n "$original_image_id" ]; then
        original_image_ref="$(docker image inspect "$original_image_id" \
          --format '{{index .RepoDigests 0}}')"
        if printf '%s\n' "$original_image_ref" | \
          grep -Eq '^.+@sha256:[0-9a-f]{64}$'; then
          printf '%s\n' "$original_image_ref" \
            > "$INSPECTFLOW_RESTORE_TEMP/original-image-ref.txt"
          chmod 600 "$INSPECTFLOW_RESTORE_TEMP/original-image-ref.txt"
        else
          echo '目前 image 沒有 RepoDigest；other 無快速回退記錄。' >&2
        fi
      else
        echo '沒有執行中的原 app；other 無原 image 回退記錄' >&2
      fi
    else
      if [ -f image-ref.txt ]; then
        if [ "$(cat image-ref.txt)" != "$SAVED_IMAGE_REF" ]; then
          echo 'image-ref.txt 與升級前 SAVE 不符，停止' >&2
          return 1
        fi
        cp image-ref.txt "$INSPECTFLOW_RESTORE_TEMP/original-image-ref.txt"
      else
        printf '%s\n' "$SAVED_IMAGE_REF" \
          > "$INSPECTFLOW_RESTORE_TEMP/original-image-ref.txt"
      fi
      chmod 600 "$INSPECTFLOW_RESTORE_TEMP/original-image-ref.txt"
    fi
    original down
    RESTORE_STAGE=down
    restore_state_write "$STATE_PATH"
  fi
  if [ "$RESTORE_STAGE" = down ]; then
    maintenance run --rm --no-deps -T app python - <<'PY'
import os
import stat


# CHECK_ONLY 會留下活動鎖；只允許此檔，其他內容仍視為非空目錄。
def require_empty_or_check_lock(directory_fd, allow_check_lock):
    entries = os.listdir(directory_fd)
    if not entries:
        return
    lock_name = '.restore-active.lock'
    if not allow_check_lock or entries != [lock_name]:
        raise SystemExit('target非新空目錄，停止；不得chown既有data')
    try:
        lock_fd = os.open(
            lock_name,
            os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
            dir_fd=directory_fd,
        )
    except OSError as exc:
        raise SystemExit(
            'target 的還原活動鎖不符合預期，停止'
        ) from exc
    try:
        info = os.fstat(lock_fd)
        if (
            not stat.S_ISREG(info.st_mode)
            or info.st_nlink != 1
            or info.st_size != 0
        ):
            raise SystemExit(
                'target 的還原活動鎖不符合預期，停止'
            )
    finally:
        os.close(lock_fd)

parent = os.open(
    '/restore-target', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
)
try:
    for name in ('data', 'uploads'):
        fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW,
                     dir_fd=parent)
        try:
            require_empty_or_check_lock(fd, name == 'data')
            os.fchmod(fd, 0o700)
            os.fchown(fd, 999, 999)
        finally:
            os.close(fd)
finally:
    os.close(parent)
PY
    marker_state="$(restore_marker_state \
      "$INSPECTFLOW_RESTORE_TARGET/data" '.restore-in-progress.json')"
    [ "$marker_state" = absent ] || {
      echo 'target 有未完成的還原標記；停止並保留 target' >&2
      return 1
    }
    RESTORE_STAGE=confirming
    restore_state_write "$STATE_PATH"
  fi
  echo '執行確認還原；中斷後以 --reuse 重入同一 state。'
  restore_cli confirm
  RESTORE_STAGE=complete
  restore_state_write "$STATE_PATH"
  printf '還原完成；target 保留在 %s。\n' \
    "$INSPECTFLOW_RESTORE_TARGET"
}
if [ "$MODE" = reuse ]; then
  restore_state_load "$STATE_PATH"
  restore_selected
  exit $?
fi

select_new() {
  INSPECTFLOW_RESTORE_TARGET="$(mktemp -d \
    "$PWD/restore-target.XXXXXXXX")" || {
    echo '無法建立新的還原 target，停止' >&2
    return 1
  }
  export INSPECTFLOW_RESTORE_TARGET
  INSPECTFLOW_RESTORE_TEMP="$(mktemp -d "$PWD/restore-tmp.XXXXXXXX")" || {
    rmdir "$INSPECTFLOW_RESTORE_TARGET" 2>/dev/null || true
    echo '無法建立還原暫存目錄，停止' >&2
    return 1
  }
  export INSPECTFLOW_RESTORE_TEMP
: "${INSPECTFLOW_RESTORE_BACKUPS:?先設定實際線上備份根目錄}"
printf '可用備份（含 -keep；逐筆顯示時間與版本）：\n'
BACKUP_CANDIDATES="$(backup_run "$INSPECTFLOW_RESTORE_BACKUPS" \
  find "$INSPECTFLOW_RESTORE_BACKUPS" \
  -mindepth 1 -maxdepth 1 -type d -name 'inspectflow-backup-*' -print)"
while IFS= read -r candidate; do
  [ -n "$candidate" ] || continue
  candidate_name="${candidate##*/}"
  if printf '%s\n' "$candidate_name" | grep -Eq \
    '^inspectflow-backup-[0-9]{8}T[0-9]{6}Z(-keep)?$' && \
    backup_run "$candidate/manifest.json" \
      test -f "$candidate/manifest.json" && \
    backup_run "$candidate/manifest.json" \
      test ! -L "$candidate/manifest.json"; then
    # jq filter 是程式文字，必須保留單引號供 jq 解析。
    # shellcheck disable=SC2016
    candidate_version="$(backup_run "$candidate/manifest.json" \
      jq -er --arg name "$candidate_name" \
      'select(.name == $name) | .app.version | strings' \
      "$candidate/manifest.json")"
    # jq filter 是程式文字，必須保留單引號供 jq 解析。
    # shellcheck disable=SC2016
    candidate_created_at="$(backup_run "$candidate/manifest.json" \
      jq -er --arg name "$candidate_name" \
      'select(.name == $name) | .created_at | strings' \
      "$candidate/manifest.json")"
    printf '%s\t%s\tv%s\n' \
      "$candidate_name" "$candidate_created_at" "$candidate_version"
  fi
done <<EOF
$BACKUP_CANDIDATES
EOF
# 正式複本切換沿用原 Compose 專案識別，不改名。
# 另資料夾演練只在該資料夾設唯一 COMPOSE_PROJECT_NAME。
# -p 不會隔離固定 named volume；啟動前載入 layout 並確認
# config 的 /data 與 /uploads 都指向新 target，否則停止。
mkdir "$INSPECTFLOW_RESTORE_TARGET/data" "$INSPECTFLOW_RESTORE_TARGET/uploads"
# 三個用途互斥；只有兩種升級用途會讀 SAVE。
if [ -n "$RESTORE_PURPOSE_DEFAULT" ]; then
  RESTORE_PURPOSE="$RESTORE_PURPOSE_DEFAULT"
else
  printf '還原用途（upgrade-return / upgrade-copy / other）：'
  IFS= read -r RESTORE_PURPOSE
fi
case "$RESTORE_PURPOSE" in
  upgrade-return|upgrade-copy)
    load_upgrade_save
    NAME="$SAVED_BACKUP_NAME"
    printf '升級前備份：%s\n備份時間（UTC）：%s\n' \
      "$NAME" "$SAVED_BACKUP_CREATED_AT"
    printf '備份版本：v%s\n' \
      "$SAVED_BACKUP_VERSION"
    printf '請再次輸入完整 NAME：'
    IFS= read -r CONFIRM_NAME
    if [ "$CONFIRM_NAME" != "$NAME" ]; then
      echo '未確認或名稱不符，停止還原' >&2
      exit 1
    fi
    ;;
  other)
    printf '請從上表手動輸入完整 NAME（不自動選最新）：'
    IFS= read -r NAME
    ;;
  *) echo '還原用途無效，停止' >&2; exit 1 ;;
esac

if ! printf '%s\n' "$NAME" | grep -Eq \
  '^inspectflow-backup-[0-9]{8}T[0-9]{6}Z(-keep)?$'; then
  echo '備份 NAME 格式無效，停止' >&2
  exit 1
fi
BACKUP_DIR="$INSPECTFLOW_RESTORE_BACKUPS/$NAME"
if ! backup_run "$BACKUP_DIR" test -d "$BACKUP_DIR"; then
  echo '指定備份目錄不存在或無法讀取／驗證，停止' >&2
  exit 1
fi
if ! backup_run "$BACKUP_DIR/manifest.json" \
  test -f "$BACKUP_DIR/manifest.json"; then
  echo 'manifest.json 不存在或無法讀取／驗證，停止' >&2
  exit 1
fi
if ! backup_run "$BACKUP_DIR/manifest.json" \
  test ! -L "$BACKUP_DIR/manifest.json"; then
  echo 'manifest.json 是符號連結，停止還原' >&2
  exit 1
fi
# jq filter 由 jq 解析；Bash 不得展開其中的變數。
# shellcheck disable=SC2016
BACKUP_VERSION="$(backup_run "$BACKUP_DIR/manifest.json" \
  jq -er --arg name "$NAME" \
  'select(.name == $name) | .app.version | strings' \
  "$BACKUP_DIR/manifest.json")"
# jq filter 由 jq 解析，必須保留為字面參數。
# shellcheck disable=SC2016
BACKUP_CREATED_AT="$(backup_run "$BACKUP_DIR/manifest.json" \
  jq -er --arg name "$NAME" \
  'select(.name == $name) | .created_at | strings' \
  "$BACKUP_DIR/manifest.json")"
test -n "$BACKUP_VERSION"
test -n "$BACKUP_CREATED_AT"
printf '%s\n' "$BACKUP_VERSION" | \
  grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || {
    echo '備份版本格式無效，停止還原' >&2; exit 1;
  }
# jq filter 由 jq 解析；Bash 不得展開其中的變數。
# shellcheck disable=SC2016
BACKUP_IMAGE_NAME="$(backup_run "$BACKUP_DIR/manifest.json" \
  jq -er --arg name "$NAME" \
  'select(.name == $name) | .image.name | strings' \
  "$BACKUP_DIR/manifest.json")"
# jq filter 由 jq 解析，必須保留為字面參數。
# shellcheck disable=SC2016
BACKUP_IMAGE_DIGEST="$(backup_run "$BACKUP_DIR/manifest.json" \
  jq -er --arg name "$NAME" \
  'select(.name == $name) | .image.digest | strings' \
  "$BACKUP_DIR/manifest.json")"
printf '%s\n' "$BACKUP_IMAGE_DIGEST" | \
  grep -Eq '^sha256:[0-9a-f]{64}$' || {
    echo 'manifest image digest 格式無效，停止還原' >&2; exit 1;
  }
if [ "$RESTORE_PURPOSE" != 'other' ] && \
  [ "$BACKUP_VERSION" != "$SAVED_BACKUP_VERSION" ]; then
  echo '備份版本與升級前記錄不符，停止還原' >&2
  exit 1
fi
printf '選定備份：%s\n備份時間（UTC）：%s\n備份版本：v%s\n' \
  "$NAME" "$BACKUP_CREATED_AT" "$BACKUP_VERSION"
RESTORE_ALLOW=
if [ "$RESTORE_PURPOSE" = 'other' ]; then
  printf '核對以上資訊；若同意繼續，請再次輸入完整 NAME：'
  IFS= read -r CONFIRM_NAME
  if [ "$CONFIRM_NAME" != "$NAME" ]; then
    echo '未確認或名稱不符，停止還原' >&2
    exit 1
  fi
  printf 'manifest 記錄的 image：%s@%s\n' \
    "$BACKUP_IMAGE_NAME" "$BACKUP_IMAGE_DIGEST"
  printf '請輸入可用的還原工具 image 完整 digest reference：'
  export INSPECTFLOW_RESTORE_TOOL_IMAGE
  IFS= read -r INSPECTFLOW_RESTORE_TOOL_IMAGE
  test -n "$INSPECTFLOW_RESTORE_TOOL_IMAGE"
  if ! printf '%s\n' "$INSPECTFLOW_RESTORE_TOOL_IMAGE" | grep -Eq \
    '^.+@sha256:[0-9a-f]{64}$'; then
    echo '工具 image 必須使用完整 sha256 digest reference，停止' >&2
    exit 1
  fi
  if ! docker image inspect "$INSPECTFLOW_RESTORE_TOOL_IMAGE" \
    >/dev/null 2>&1; then
    docker pull "$INSPECTFLOW_RESTORE_TOOL_IMAGE"
  fi
elif [ "$RESTORE_PURPOSE" = 'upgrade-copy' ]; then
  if [ -n "$RESTORE_TOOL_IMAGE_OVERRIDE" ]; then
    INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF="$RESTORE_TOOL_IMAGE_OVERRIDE"
  fi
  INSPECTFLOW_RESTORE_TOOL_IMAGE="${INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF:-}"
  if ! printf '%s\n' "$INSPECTFLOW_RESTORE_TOOL_IMAGE" | \
    grep -Eq '^.+@sha256:[0-9a-f]{64}$'; then
    echo '5.1 目標 image 必須是完整 digest reference，停止' >&2
    exit 1
  fi
  if version_needs_new_tool "$BACKUP_VERSION"; then
    RESTORE_ALLOW=--allow-upgrade
  fi
elif [ "$RESTORE_PURPOSE" = 'upgrade-return' ]; then
  if version_needs_new_tool "$BACKUP_VERSION"; then
    INSPECTFLOW_RESTORE_TOOL_IMAGE="$RESTORE_TOOL_IMAGE_OVERRIDE"
    if [ -z "$INSPECTFLOW_RESTORE_TOOL_IMAGE" ]; then
      printf '請輸入可用的新版本還原工具 image 完整 digest：'
      IFS= read -r INSPECTFLOW_RESTORE_TOOL_IMAGE
    fi
    if ! printf '%s\n' "$INSPECTFLOW_RESTORE_TOOL_IMAGE" | \
      grep -Eq '^.+@sha256:[0-9a-f]{64}$'; then
      echo '工具 image 必須使用完整 sha256 digest reference，停止' >&2
      exit 1
    fi
    RESTORE_ALLOW=--allow-upgrade
  else
    # jq 篩選式需保留字面欄位名稱，避免 shell 展開內容。
    # shellcheck disable=SC2016
    INSPECTFLOW_RESTORE_TOOL_IMAGE="$(backup_run \
      "$BACKUP_DIR/manifest.json" jq -er --arg name "$NAME" \
      'select(.name == $name) | .image.name + "@" + .image.digest' \
      "$BACKUP_DIR/manifest.json")"
  fi
fi
RESTORE_ALLOW="${RESTORE_ALLOW:-}"
if ! printf '%s\n' "$INSPECTFLOW_RESTORE_TOOL_IMAGE" | \
  grep -Eq '^.+@sha256:[0-9a-f]{64}$'; then
  echo '還原工具 image 必須使用完整 digest reference，停止' >&2
  exit 1
fi
TOOL_IMAGE_DIGEST="${INSPECTFLOW_RESTORE_TOOL_IMAGE##*@}"
if version_needs_new_tool "$BACKUP_VERSION" && \
  [ "$TOOL_IMAGE_DIGEST" = "$BACKUP_IMAGE_DIGEST" ]; then
  echo '舊版備份必須用含 restore CLI 的較新工具 image，停止' >&2
  exit 1
fi
if [ "$RESTORE_PURPOSE" = 'upgrade-copy' ] && \
  [ "$TOOL_IMAGE_DIGEST" = "$BACKUP_IMAGE_DIGEST" ]; then
  echo 'upgrade-copy 必須使用目標新版 image，不能沿用備份 image' >&2
  exit 1
fi
if [ "$TOOL_IMAGE_DIGEST" = "$BACKUP_IMAGE_DIGEST" ]; then
  RESTORE_ALLOW=
else
  RESTORE_ALLOW=--allow-upgrade
fi
if ! docker image inspect "$INSPECTFLOW_RESTORE_TOOL_IMAGE" \
  >/dev/null 2>&1; then
  docker pull "$INSPECTFLOW_RESTORE_TOOL_IMAGE"
fi
export INSPECTFLOW_RESTORE_TOOL_IMAGE RESTORE_ALLOW
RESTORE_STAGE=selected
  RESTORE_STATE_PATH="$STATE_PATH"
  restore_state_write "$RESTORE_STATE_PATH"
  printf '選擇已保存：%s\n' "$RESTORE_STATE_PATH"
}
select_new
restore_selected
