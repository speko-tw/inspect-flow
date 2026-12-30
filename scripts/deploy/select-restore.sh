set -euo pipefail
source ./restore-functions.sh
# 兩個 mktemp 都建立全新目錄；target 底下再建空的 data、uploads。
export INSPECTFLOW_RESTORE_TARGET="$(mktemp -d "$PWD/restore-target.XXXXXXXX")"
export INSPECTFLOW_RESTORE_TEMP="$(mktemp -d "$PWD/restore-tmp.XXXXXXXX")"
: "${INSPECTFLOW_RESTORE_BACKUPS:?先設定實際線上備份根目錄}"
printf '可用備份（含 -keep；逐筆顯示時間與版本）：\n'
BACKUP_CANDIDATES="$(backup_run find "$INSPECTFLOW_RESTORE_BACKUPS" \
  -mindepth 1 -maxdepth 1 -type d -name 'inspectflow-backup-*' -print)"
while IFS= read -r candidate; do
  [ -n "$candidate" ] || continue
  candidate_name="${candidate##*/}"
  if printf '%s\n' "$candidate_name" | grep -Eq \
    '^inspectflow-backup-[0-9]{8}T[0-9]{6}Z(-keep)?$' && \
    backup_run test -f "$candidate/manifest.json" && \
    backup_run test ! -L "$candidate/manifest.json"; then
    candidate_version="$(backup_run jq -er --arg name "$candidate_name" \
      'select(.name == $name) | .app.version | strings' \
      "$candidate/manifest.json")"
    candidate_created_at="$(backup_run jq -er --arg name "$candidate_name" \
      'select(.name == $name) | .created_at | strings' \
      "$candidate/manifest.json")"
    printf '%s\t%s\tv%s\n' \
      "$candidate_name" "$candidate_created_at" "$candidate_version"
  fi
done <<EOF
$BACKUP_CANDIDATES
EOF
# 正式複本切換沿用原 Compose 專案識別，不改名。
# 另資料夾演練只在該資料夾的 .env 設唯一 COMPOSE_PROJECT_NAME，所有函式沿用同值。
# -p 不會隔離固定名稱的 named volume；啟動前載入 restore-layout 並確認
# config 的 /data 與 /uploads 都指向新 target，否則停止。
mkdir "$INSPECTFLOW_RESTORE_TARGET/data" "$INSPECTFLOW_RESTORE_TARGET/uploads"
# 三個用途互斥；只有兩種升級用途會讀 SAVE。
printf '還原用途（upgrade-return / upgrade-copy / other）：'
IFS= read -r RESTORE_PURPOSE
case "$RESTORE_PURPOSE" in
  upgrade-return|upgrade-copy)
    load_upgrade_save
    NAME="$SAVED_BACKUP_NAME"
    printf '升級前備份：%s\n備份時間（UTC）：%s\n備份版本：v%s\n' \
      "$NAME" "$SAVED_BACKUP_CREATED_AT" "$SAVED_BACKUP_VERSION"
    printf '請再次輸入完整 NAME：'
    IFS= read -r CONFIRM_NAME
    if [ "$CONFIRM_NAME" != "$NAME" ]; then
      echo '未確認或名稱不符，停止還原' >&2
      exit 1
    fi
    ;;
  other)
    printf '請從上表手動輸入要還原的完整 NAME（不會自動選最新）：'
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
if ! backup_run test -d "$BACKUP_DIR"; then
  echo '找不到指定的備份目錄，停止' >&2
  exit 1
fi
if ! backup_run test -f "$BACKUP_DIR/manifest.json"; then
  echo '指定的備份缺少 manifest.json，停止' >&2
  exit 1
fi
if ! backup_run test ! -L "$BACKUP_DIR/manifest.json"; then
  echo 'manifest.json 是符號連結，停止還原' >&2
  exit 1
fi
BACKUP_VERSION="$(backup_run jq -er --arg name "$NAME" \
  'select(.name == $name) | .app.version | strings' \
  "$BACKUP_DIR/manifest.json")"
BACKUP_CREATED_AT="$(backup_run jq -er --arg name "$NAME" \
  'select(.name == $name) | .created_at | strings' \
  "$BACKUP_DIR/manifest.json")"
test -n "$BACKUP_VERSION"
test -n "$BACKUP_CREATED_AT"
printf '%s\n' "$BACKUP_VERSION" | \
  grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || {
    echo '備份版本格式無效，停止還原' >&2; exit 1;
  }
BACKUP_IMAGE_NAME="$(backup_run jq -er --arg name "$NAME" \
  'select(.name == $name) | .image.name | strings' \
  "$BACKUP_DIR/manifest.json")"
BACKUP_IMAGE_DIGEST="$(backup_run jq -er --arg name "$NAME" \
  'select(.name == $name) | .image.digest | strings' \
  "$BACKUP_DIR/manifest.json")"
printf '%s\n' "$BACKUP_IMAGE_DIGEST" | \
  grep -Eq '^sha256:[0-9a-f]{64}$' || {
    echo 'manifest image digest 格式無效，停止還原' >&2; exit 1;
  }
BACKUP_IMAGE_REF="$BACKUP_IMAGE_NAME@$BACKUP_IMAGE_DIGEST"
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
    printf '請輸入可用的新版本還原工具 image 完整 digest：'
    IFS= read -r INSPECTFLOW_RESTORE_TOOL_IMAGE
    if ! printf '%s\n' "$INSPECTFLOW_RESTORE_TOOL_IMAGE" | \
      grep -Eq '^.+@sha256:[0-9a-f]{64}$'; then
      echo '工具 image 必須使用完整 sha256 digest reference，停止' >&2
      exit 1
    fi
    RESTORE_ALLOW=--allow-upgrade
  else
    INSPECTFLOW_RESTORE_TOOL_IMAGE="$(backup_run jq -er --arg name "$NAME" \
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
RESTORE_STATE="$INSPECTFLOW_RESTORE_TEMP/restore-selection.env"
{
  printf 'export INSPECTFLOW_RESTORE_TARGET=%q\n' "$INSPECTFLOW_RESTORE_TARGET"
  printf 'export INSPECTFLOW_RESTORE_TEMP=%q\n' "$INSPECTFLOW_RESTORE_TEMP"
  printf 'export INSPECTFLOW_RESTORE_BACKUPS=%q\n' "$INSPECTFLOW_RESTORE_BACKUPS"
  printf 'export SAVE=%q\n' "${SAVE:-}"
  printf 'export SAVE_RECORD_PATH=%q\n' "${SAVE_RECORD_PATH:-}"
  printf 'export SAVED_IMAGE_REF=%q\n' "${SAVED_IMAGE_REF:-}"
  printf 'export NAME=%q\n' "$NAME"
  printf 'export BACKUP_DIR=%q\n' "$BACKUP_DIR"
  printf 'export BACKUP_VERSION=%q\n' "$BACKUP_VERSION"
  printf 'export BACKUP_CREATED_AT=%q\n' "$BACKUP_CREATED_AT"
  printf 'export RESTORE_PURPOSE=%q\n' "$RESTORE_PURPOSE"
  printf 'export RESTORE_ALLOW=%q\n' "$RESTORE_ALLOW"
  printf 'export INSPECTFLOW_RESTORE_TOOL_IMAGE=%q\n' \
    "$INSPECTFLOW_RESTORE_TOOL_IMAGE"
  if [ "$RESTORE_PURPOSE" = 'upgrade-copy' ]; then
    printf 'export INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF=%q\n' \
      "$INSPECTFLOW_RESTORE_TOOL_IMAGE"
  fi
} > "$RESTORE_STATE"
chmod 600 "$RESTORE_STATE"
printf '選擇已保存；在原維護 shell 執行：source %q\n' "$RESTORE_STATE"
