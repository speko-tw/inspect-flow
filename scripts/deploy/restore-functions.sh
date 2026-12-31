# shellcheck shell=bash
# 維護入口共用相同前置檢查，缺工具時不得先停站。
require_maintenance_tools() {
  local tool
  for tool in docker jq python3 sha256sum; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      printf '主機缺少 %s；請先安裝，再重跑原命令，尚未停站。\n' \
        "$tool" >&2
      return 2
    fi
  done
  if ! python3 -I -c 'import sys; sys.exit(sys.version_info < (3, 6))'; then
    echo '主機需要 Python 3.6 或更新版本；尚未停站，請先升級。' >&2
    return 2
  fi
}
# 每個入口最多驗證一次；停站後的受限操作仍只用 sudo -n。
require_sudo_authentication() {
  [ "${MAINTENANCE_SUDO_VALIDATED:-0}" = 1 ] && return 0
  if ! sudo -v; then
    echo '需要 sudo；認證失敗，停止本次操作，尚未執行停站。' >&2
    return 2
  fi
  MAINTENANCE_SUDO_VALIDATED=1
}
authenticate_maintenance_paths() {
  local backup_path="$1" proxy_path="${2:-}" candidate need=0 paths
  if [ -n "$proxy_path" ]; then
    operator_restore "$proxy_path" "$proxy_path" path probe || return $?
  fi
  if [ -n "$backup_path" ]; then
    if ! backup_path_accessible "$backup_path"; then
      need=1
    elif [ -d "$backup_path" ]; then
      # 根目錄可讀仍可能有 0700 的容器備份或 0600 manifest。
      if paths="$(find "$backup_path" -maxdepth 2 \
        \( -type d -o -name manifest.json \) -print 2>/dev/null)"; then
        while IFS= read -r candidate; do
          if ! backup_path_accessible "$candidate"; then need=1; fi
        done <<< "$paths"
      else
        need=1
      fi
    fi
  fi
  if [ -n "$proxy_path" ] && { [ ! -r "$proxy_path" ] || \
    ! operator_writable "$proxy_path"; }; then
    need=1
  fi
  if [ "$need" = 1 ]; then
    require_sudo_authentication || return 2
  fi
  return 0
}
# 快照根目錄只在建立時提權，後續每筆 SAVE 都由維護者直接存取。
ensure_save_root() {
  local root="$1"
  if [ -L "$root" ]; then
    echo 'SAVE 根目錄不得是符號連結，尚未停站。' >&2
    return 2
  fi
  if [ ! -e "$root" ]; then
    require_sudo_authentication || return 2
    sudo -n install -d -m 700 -o "$(id -u)" -g "$(id -g)" "$root" || return 1
  fi
  if [ ! -d "$root" ] || [ ! -O "$root" ] || \
    [ ! -w "$root" ] || [ ! -r "$root" ] || [ ! -x "$root" ]; then
    echo 'SAVE 根目錄須由目前維護者擁有且可讀寫；尚未停站。' >&2
    printf 'sudo chown %q %q && sudo chmod 700 %q\n' \
      "$(id -u):$(id -g)" "$root" "$root" >&2
    return 2
  fi
  chmod 700 "$root"
}
atomic_report() (
  # 不讓失敗或空輸出覆蓋已驗證的報告；暫存檔與目的檔在同一目錄。
  set -e
  local target="$1" temp
  shift
  temp="$(mktemp "$target.tmp.XXXXXXXX")" || exit 1
  trap 'rm -f "$temp"' EXIT
  trap - ERR
  chmod 600 "$temp" || exit 1
  "$@" > "$temp"
  [ -s "$temp" ] || { echo '完整性報告為空，保留原檔。' >&2; exit 1; }
  python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "$temp" || exit 1
  mv -f "$temp" "$target"
)
# 報告產生中不能停站；唯讀查詢失敗也視為尚未確認，不猜測零筆。
require_no_running_reports() {
  local count
  count="$(compose_base exec -T app python -c '
import sqlite3
from app.cli.ops_common import resolve_database_path
path = resolve_database_path(None)
with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True) as db:
    count = db.execute(
        "SELECT count(*) FROM report_generation_attempts WHERE status=?",
        ("RUNNING",),
    ).fetchone()[0]
print(count)
')" || return 1
  if ! printf '%s\n' "$count" | grep -Eq '^[0-9]+$'; then
    echo '無法確認報告產生狀態，尚未停站。' >&2
    return 1
  fi
  if [ "$count" -ne 0 ]; then
    echo '報告仍在產生中，尚未停站；請稍後重跑原命令。' >&2
    return 2
  fi
}
saved_read() {
  sed -n '1p' "$1"
}
save_run() {
  # SAVE 由維護者擁有，不以提權掩蓋不可讀的設定快照。
  shift
  "$@"
}
saved_original() {
  local saved_env saved_map original_path saved_path status env_name
  local -a compose_args=()
  local -a clean_compose_env=()
  saved_env="$(mktemp "$PWD/.inspectflow-saved-env.XXXXXXXX")" || return 1
  chmod 600 "$saved_env" || { rm -f "$saved_env"; return 1; }
  if ! save_run "$SAVE/.env" cat "$SAVE/.env" > "$saved_env"; then
    rm -f "$saved_env"
    return 1
  fi
  saved_map="$(save_run "$SAVE/upgrade-compose-files" \
    cat "$SAVE/upgrade-compose-files")" || {
    rm -f "$saved_env"
    return 1
  }
  while IFS="$(printf '\t')" read -r original_path saved_path; do
    if [ -z "$original_path" ] || [ -z "$saved_path" ]; then
      continue
    fi
    if ! save_run "$SAVE/$saved_path" test -f "$SAVE/$saved_path"; then
      rm -f "$saved_env"
      return 1
    fi
    compose_args+=(-f "$SAVE/$saved_path")
  done <<< "$saved_map"
  while IFS= read -r env_name; do
    case "$env_name" in
      COMPOSE_*|INSPECTFLOW_*) clean_compose_env+=(-u "$env_name") ;;
    esac
  done < <(compgen -e)
  if env "${clean_compose_env[@]}" \
    docker compose --project-directory "$PWD" --env-file "$saved_env" \
    "${compose_args[@]}" "$@"; then
    status=0
  else
    status=$?
  fi
  rm -f "$saved_env"
  return "$status"
}
# 原子替換需要父目錄權限；不可因舊工具把檔案交給維護者就省略 sudo。
operator_writable() {
  local target parent
  target="$(operator_path "$1")" || return 1
  parent="$(dirname "$target")"
  [ -w "$parent" ] && [ -x "$parent" ] && \
    { [ ! -e "$target" ] || \
      { [ -w "$target" ] && [ -O "$target" ]; }; }
}
# 提權只處理受限目的地；停站後不能停在密碼提示。
operator_run() {
  local target="$1"
  shift
  if operator_writable "$target"; then "$@"; else sudo -n "$@"; fi
}
# Python 3.6 共用規劃器：預檢與換檔解析同一實體路徑、型別及權限。
operator_restore() {
  local source="$1" target="$2" kind="$3" phase="${4:-restore}"
  local program python status caller_uid caller_groups
  shift 3
  [ "$#" -eq 0 ] || shift
  python="$(command -v python3)" || return 2
  case "$python" in
    /*) ;;
    *) echo 'python3 必須可解析為絕對路徑，尚未停站。' >&2; return 2 ;;
  esac
  caller_uid="$(id -u)"
  caller_groups="$(id -G)"
  program="$(cat <<'PY_OPERATOR_RESTORE'
import errno
import filecmp
import os
from pathlib import Path
import shutil
import stat
import sys
import tempfile

phase, source_arg, target_arg, kind, caller_uid, caller_groups = sys.argv[1:7]
caller_uid = int(caller_uid)
caller_groups = {int(group) for group in caller_groups.split()}
extra = sys.argv[7:]


def physical(path, tree=False, required=False):
    path = Path(path)
    if tree and path.is_symlink():
        raise ValueError("config 目錄不可是捷徑；尚未停站，請使用實體目錄")
    try:
        resolved = path.resolve(strict=required or path.is_symlink())
        if not resolved.parent.is_dir():
            raise ValueError("實體檔所在目錄不存在")
        if resolved.exists():
            valid = resolved.is_dir() if tree else resolved.is_file()
            if not valid:
                raise ValueError("目的地不是一般目錄" if tree else
                                 "捷徑目的地或來源不是一般檔案")
        return resolved
    except (FileNotFoundError, RuntimeError):
        raise ValueError("檔案或捷徑不存在、斷裂或形成迴圈；尚未停站")
    except OSError as error:
        if error.errno == errno.ELOOP:
            raise ValueError("捷徑形成迴圈；尚未停站")
        raise


def entries(root):
    yield root
    if root.is_dir() and not root.is_symlink():
        for child in root.iterdir():
            yield from entries(child)


def metadata(path):
    info = path.lstat()
    return info.st_uid, info.st_gid, stat.S_IMODE(info.st_mode)


def apply_metadata(path, values):
    uid, gid, mode = values
    info = path.lstat()
    if (info.st_uid, info.st_gid) != (uid, gid):
        os.chown(str(path), uid, gid, follow_symlinks=False)
    if not path.is_symlink():
        os.chmod(str(path), mode)


def equal(left, right):
    if not right.exists() and not right.is_symlink():
        return False
    if stat.S_IFMT(left.lstat().st_mode) != stat.S_IFMT(right.lstat().st_mode):
        return False
    if metadata(left) != metadata(right):
        return False
    if left.is_symlink():
        return os.readlink(str(left)) == os.readlink(str(right))
    if left.is_dir():
        names = {p.name for p in left.iterdir()}
        return names == {p.name for p in right.iterdir()} and all(
            equal(left / name, right / name) for name in names
        )
    return filecmp.cmp(str(left), str(right), shallow=False)


def cleanup(temporary):
    try:
        # copytree 沿用來源的唯讀 mode，先修復本次 stage 的可遍歷性。
        for root, dirs, files in os.walk(str(temporary)):
            os.chmod(root, 0o700)
            for name in dirs:
                path = os.path.join(root, name)
                if not os.path.islink(path):
                    os.chmod(path, 0o700)
        shutil.rmtree(str(temporary))
    except OSError:
        print("警告：本次暫存目錄未清除：" + str(temporary), file=sys.stderr)


def main():
    tree = kind == "tree"
    source = physical(source_arg, tree, required=kind not in ("env", "path"))
    target = physical(target_arg, tree)
    reading = kind in ("read", "path")
    paths = list(entries(source)) if tree else [source]
    if target.exists() and not reading:
        paths.extend(entries(target))
    values = metadata(target) if target.exists() else (
        os.geteuid(), os.getegid(), 0o600
    )
    if (Path(target_arg).name == ".env" or kind == "env") and not reading:
        uid, gid, mode = values
        mode &= 0o770
        # 保留維護者原有的 owner/group 讀權限；不能靠 world read 繼續。
        readable = caller_uid == 0 or bool(mode & (
            0o400 if uid == caller_uid else
            0o040 if gid in caller_groups else 0o004
        ))
        if target.exists() and not readable:
            raise ValueError(".env 移除 other 權限後維護者無法讀取；"
                             "尚未停站，請先設定維護群組讀權限")
        values = uid, gid, mode
    if phase == "probe":
        if not reading and not os.access(str(target.parent), os.W_OK | os.X_OK):
            raise PermissionError()
        for path in paths:
            if not path.exists() and kind in ("env", "path"):
                continue
            info = path.lstat()
            if not (stat.S_ISREG(info.st_mode) or stat.S_ISDIR(info.st_mode)
                    or stat.S_ISLNK(info.st_mode)):
                raise ValueError("config 含不支援的檔案型別；尚未停站")
            if kind != "path" and not path.is_symlink():
                if not os.access(str(path), os.R_OK):
                    raise PermissionError()
                if path.is_dir() and not os.access(str(path), os.X_OK):
                    raise PermissionError()
            if not reading and os.geteuid() != 0 and (
                info.st_uid != os.geteuid()
                or info.st_gid not in set(os.getgroups() + [os.getegid()])
            ):
                raise PermissionError()
        return
    if kind == "path":
        print(str(source))
        return
    if kind == "read":
        sys.stdout.buffer.write(source.read_bytes())
        return
    if not tree:
        data = source.read_bytes() if source.exists() else b""
        if kind == "env":
            key, value = [arg.encode("utf-8") for arg in extra]
            lines = data.splitlines(True)
            matches = [i for i, line in enumerate(lines)
                       if line.startswith(key + b"=")]
            if matches:
                index = matches[-1]
                line = lines[index]
                ending = (b"\r\n" if line.endswith(b"\r\n") else
                          b"\n" if line.endswith(b"\n") else
                          b"\r" if line.endswith(b"\r") else b"")
                lines[index] = key + b"=" + value + ending
                data = b"".join(lines)
            else:
                ending = b"\r\n" if b"\r\n" in data else b"\n"
                if data and not data.endswith((b"\n", b"\r")):
                    data += ending
                data += key + b"=" + value + ending
        if target.exists() and target.read_bytes() == data:
            if metadata(target) != values:
                apply_metadata(target, values)
            return
        fd, temporary = tempfile.mkstemp(
            dir=str(target.parent), prefix="." + target.name + ".restore."
        )
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(data)
                stream.flush()
                info = os.fstat(stream.fileno())
                if (info.st_uid, info.st_gid) != values[:2]:
                    os.fchown(stream.fileno(), *values[:2])
                os.fchmod(stream.fileno(), values[2])
                os.fsync(stream.fileno())
            os.replace(temporary, str(target))
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)
        return
    temporary = Path(tempfile.mkdtemp(
        dir=str(target.parent), prefix="." + target.name + ".restore."
    ))
    try:
        staged = temporary / "payload"
        shutil.copytree(str(source), str(staged), symlinks=True)
        for path in entries(staged):
            relative = path.relative_to(staged)
            previous, original = target / relative, source / relative
            if (previous.exists() or previous.is_symlink()) and (
                stat.S_IFMT(previous.lstat().st_mode)
                == stat.S_IFMT(path.lstat().st_mode)
            ):
                original = previous
            apply_metadata(path, metadata(original))
        if target.exists() and equal(staged, target):
            return
        previous = None
        if target.exists():
            previous = Path(tempfile.mkdtemp(
                dir=str(target.parent), prefix=target.name + ".before-rollback."
            ))
            previous.rmdir()
            os.replace(str(target), str(previous))
        try:
            os.replace(str(staged), str(target))
        except BaseException:
            if previous is not None:
                os.replace(str(previous), str(target))
            raise
    finally:
        cleanup(temporary)


try:
    main()
except PermissionError:
    if phase == "probe":
        sys.exit(10)
    raise
except (ValueError, OSError, RuntimeError) as error:
    print(str(error), file=sys.stderr)
    sys.exit(2)
PY_OPERATOR_RESTORE
)" || return 1
  if "$python" -I -c "$program" probe "$source" "$target" "$kind" \
    "$caller_uid" "$caller_groups" "$@"; then
    [ "$phase" != probe ] || return 0
    "$python" -I -c "$program" restore "$source" "$target" "$kind" \
      "$caller_uid" "$caller_groups" "$@"
  else
    status=$?
    [ "$status" -eq 10 ] || return "$status"
    if [ "$phase" = probe ]; then
      require_sudo_authentication || return 2
    fi
    sudo -n "$python" -I -c "$program" "$phase" \
      "$source" "$target" "$kind" "$caller_uid" "$caller_groups" "$@"
  fi
}
# config 本身的捷徑在共同預檢拒絕；既有子項 metadata 與唯讀 mode 保留。
operator_copy() { operator_restore "$1" "$2" tree; }
# 檔案捷徑指向實體檔；.env 保留 owner/group 原權限並移除 other。
operator_install() { operator_restore "$1" "$2" file; }
# 備份只需讀實體內容，不因缺少目的目錄寫權限而要求 sudo。
operator_read() { operator_restore "$1" "$1" read; }
# Nginx mount 與 SAVE 共用解析後的實體路徑。
operator_path() { operator_restore "$1" "$1" path; }
# 寫 .env 的入口在任何 migration 或部署變更前呼叫此預檢。
authenticate_env_write() { operator_restore .env .env env probe KEY value; }
backup_path_accessible() {
  # 用實際 operand 判斷讀取與目錄搜尋權限，避免只檢查備份根目錄。
  local path="$1" parent
  case "$path" in
    */*)
      parent="${path%/*}"
      [ -n "$parent" ] || parent=/
      ;;
    *) parent=. ;;
  esac
  if [ -d "$path" ]; then
    [ -r "$path" ] && [ -x "$path" ]
  elif [ -e "$path" ] || [ -L "$path" ]; then
    [ -r "$path" ] && [ -x "$parent" ]
  else
    # 父目錄可搜尋時，直接檢查不存在的 operand 已足夠。
    [ -x "$parent" ]
  fi
}
backup_run() {
  local access_path="$1"
  shift
  # 備份根目錄可讀不代表實際子項可讀，提權判斷必須用 operand。
  if backup_path_accessible "$access_path"; then
    "$@"
  else
    sudo -n "$@"
  fi
}
save_verify() {
  ( cd "$1" && sha256sum -c SHA256SUMS )
}
docker_desktop_bind_prefix() {
  local daemon_os
  [ "$(uname -s)" = Darwin ] || return 0
  daemon_os="$(docker info --format '{{.OperatingSystem}}')" || return 1
  [ "$daemon_os" = 'Docker Desktop' ] || return 0
  printf '/host_mnt'
}
recovery_mark_migration_started() {
  local state_path="$1" state_tmp state_sha
  if [ ! -f "$state_path" ] || [ -L "$state_path" ] || \
    [ ! -r "$state_path" ]; then
    echo '找不到可驗證的原站復原狀態，停止 migration' >&2
    return 1
  fi
  # 此檔是本工具序列化的執行期狀態，
  # 不是可追蹤的程式庫來源。
  # shellcheck source=/dev/null
  . "$state_path" || return 1
  [ "${RECOVERY_PROJECT:-}" = "$PWD" ] || {
    echo '原站復原狀態的部署目錄不符，停止 migration' >&2
    return 1
  }
  [ -r "${RECOVERY_OVERRIDE:-}" ] || {
    echo '原站復原 image override 不存在，停止 migration' >&2
    return 1
  }
  state_sha="$(sha256sum "$RECOVERY_OVERRIDE" | awk '{print $1}')" || \
    return 1
  [ "$state_sha" = "${RECOVERY_OVERRIDE_SHA:-}" ] || {
    echo '原站復原 image override 雜湊不符，停止 migration' >&2
    return 1
  }
  state_tmp="$(mktemp "$state_path.tmp.XXXXXXXX")" || return 1
  if ! ( umask 077
    printf 'RECOVERY_PROJECT=%q\n' "$RECOVERY_PROJECT"
    printf 'RECOVERY_OVERRIDE=%q\n' "$RECOVERY_OVERRIDE"
    printf 'RECOVERY_IMAGE_REF=%q\n' "$RECOVERY_IMAGE_REF"
    printf 'RECOVERY_OVERRIDE_SHA=%q\n' "$RECOVERY_OVERRIDE_SHA"
    printf 'RECOVERY_COMPOSE_FILES=%q\n' "$RECOVERY_COMPOSE_FILES"
    if [ -n "${RECOVERY_SAVE:-}" ]; then
      printf 'RECOVERY_SAVE=%q\n' "$RECOVERY_SAVE"
    fi
    printf 'RECOVERY_MIGRATION_STARTED=1\n'
  ) > "$state_tmp"; then
    rm -f "$state_tmp"
    return 1
  fi
  chmod 600 "$state_tmp" && mv -f "$state_tmp" "$state_path"
}
# config 子項可能由 root 擁有，須在停站前完成整組還原目的地的認證。
authenticate_saved_deployment_files() {
  local proxy_path="$1" original_path saved_path
  operator_restore "$SAVE/config" ./config tree probe || return $?
  operator_restore "$SAVE/.env" .env file probe || return $?
  operator_restore "$SAVE/proxy.conf" "$proxy_path" file probe || return $?
  while IFS="$(printf '\t')" read -r original_path saved_path; do
    [ -n "$original_path" ] && [ -n "$saved_path" ] || continue
    operator_restore "$SAVE/$saved_path" "$original_path" file probe || \
      return $?
  done < "$SAVE/upgrade-compose-files"
}
load_upgrade_save() {
  local save_record_path="${INSPECTFLOW_UPGRADE_SAVE_PATH_FILE:-}"
  if [ -z "$save_record_path" ]; then
    save_record_path="$HOME/.inspectflow-upgrade-save-path"
  fi
  INSPECTFLOW_UPGRADE_SAVE_PATH_FILE="$save_record_path"
  export INSPECTFLOW_UPGRADE_SAVE_PATH_FILE
  if [ ! -r "$save_record_path" ]; then
    echo '找不到 4.2 SAVE 記錄，停止' >&2
    return 1
  fi
  SAVE="$(sed -n '1p' "$save_record_path")" || return 1
  if [ -z "$SAVE" ]; then
    echo '4.2 SAVE 記錄是空的，停止' >&2
    return 1
  fi
  save_verify "$SAVE" || { echo '4.2 SAVE checksum 驗證失敗' >&2; return 1; }
  SAVED_BACKUP_NAME="$(saved_read "$SAVE/upgrade-backup-name")" || return 1
  SAVED_BACKUP_VERSION="$(saved_read "$SAVE/upgrade-backup-version")" || \
    return 1
  SAVED_IMAGE_REF="$(saved_read "$SAVE/upgrade-image-ref")" || return 1
  SAVED_BACKUP_ROOT="$(saved_read "$SAVE/upgrade-backup-root")" || \
    return 1
  case "$SAVED_BACKUP_ROOT" in
    /*) ;;
    *) echo '4.2 SAVE 備份根目錄無效，停止' >&2; return 1 ;;
  esac
  INSPECTFLOW_RESTORE_BACKUPS="$SAVED_BACKUP_ROOT"
  export INSPECTFLOW_RESTORE_BACKUPS
  if ! printf '%s\n' "$SAVED_IMAGE_REF" | \
    grep -Eq '^.+@sha256:[0-9a-f]{64}$'; then
    echo '4.2 SAVE image digest 無效，停止' >&2
    return 1
  fi
  case "$SAVED_BACKUP_NAME" in
    inspectflow-backup-????????T??????Z-keep) ;;
    *) echo '4.2 SAVE 備份名稱無效，停止' >&2; return 1 ;;
  esac
  SAVED_BACKUP_DIR="$INSPECTFLOW_RESTORE_BACKUPS/$SAVED_BACKUP_NAME"
  local saved_proxy_path
  saved_proxy_path="$(saved_read "$SAVE/upgrade-proxy-config-path")" || \
    return 1
  authenticate_maintenance_paths "$SAVED_BACKUP_DIR" \
    "$saved_proxy_path" || return 2
  if ! backup_run "$SAVED_BACKUP_DIR" test -d "$SAVED_BACKUP_DIR" || \
    ! backup_run "$SAVED_BACKUP_DIR/manifest.json" \
      test -f "$SAVED_BACKUP_DIR/manifest.json" || \
    ! backup_run "$SAVED_BACKUP_DIR/manifest.json" \
      test ! -L "$SAVED_BACKUP_DIR/manifest.json"; then
    echo 'SAVE 指向的備份或 manifest 不存在或無法讀取／驗證，停止還原' >&2
    return 1
  fi
  SAVED_BACKUP_CREATED_AT="$(backup_run "$SAVED_BACKUP_DIR/manifest.json" \
    jq -er \
    '.created_at | strings' "$SAVED_BACKUP_DIR/manifest.json")" || return 1
  SAVED_MANIFEST_NAME="$(backup_run "$SAVED_BACKUP_DIR/manifest.json" jq -er \
    '.name | strings' "$SAVED_BACKUP_DIR/manifest.json")" || return 1
  SAVED_MANIFEST_VERSION="$(backup_run "$SAVED_BACKUP_DIR/manifest.json" \
    jq -er \
    '.app.version | strings' "$SAVED_BACKUP_DIR/manifest.json")" || return 1
  SAVED_MANIFEST_IMAGE_NAME="$(backup_run "$SAVED_BACKUP_DIR/manifest.json" \
    jq -er \
    '.image.name | strings' "$SAVED_BACKUP_DIR/manifest.json")" || return 1
  SAVED_MANIFEST_IMAGE_DIGEST="$(backup_run \
    "$SAVED_BACKUP_DIR/manifest.json" \
    jq -er \
    '.image.digest | strings' "$SAVED_BACKUP_DIR/manifest.json")" || return 1
  if [ -z "$SAVED_BACKUP_CREATED_AT" ] || \
    [ -z "$SAVED_BACKUP_VERSION" ] || \
    [ "$SAVED_MANIFEST_NAME" != "$SAVED_BACKUP_NAME" ] || \
    [ "$SAVED_MANIFEST_VERSION" != "$SAVED_BACKUP_VERSION" ] || \
    [ "$SAVED_MANIFEST_IMAGE_NAME@$SAVED_MANIFEST_IMAGE_DIGEST" != \
      "$SAVED_IMAGE_REF" ]; then
    echo 'SAVE 記錄與升級前備份 manifest 不符，停止還原' >&2
    return 1
  fi
  return 0
}
set_env_key() {
  operator_restore .env .env env restore "$1" "$2"
}
# 只移動本工具管理的檔案；使用者自己的 Compose 順序保持原樣。
MANAGED_COMPOSE_OVERLAYS=(
  compose.restore-layout.yaml
  compose.upgrade-image.yaml
  compose.target-image.yaml
)
persist_compose_files() {
  local compose_file_value overlay compose_file managed is_managed
  local -a compose_files=()
  case "${RESTORE_PURPOSE:-}" in
    other)
      compose_file_value="$(deployment_compose_file_list)" || return 1
      ;;
    upgrade-copy)
      if [ -z "${SAVE:-}" ]; then
        echo 'upgrade-copy 缺少 SAVE，停止保存 Compose 清單' >&2
        return 1
      fi
      # awk 程式必須維持字面內容，不能由 Bash 展開。
      # shellcheck disable=SC2016
      compose_file_value="$(save_run "$SAVE/upgrade-compose-files" \
        awk -F '\t' '{ if (NR > 1) printf ":"; printf "%s", $1 }' \
        "$SAVE/upgrade-compose-files")" || return 1
      [ -n "$compose_file_value" ] || {
        echo 'SAVE 的 Compose 清單是空的，停止' >&2; return 1;
      }
      ;;
    *) echo '未記錄有效還原用途，停止保存 Compose 清單' >&2; return 1 ;;
  esac
  IFS=: read -r -a compose_files <<< "$compose_file_value"
  compose_file_value=
  for compose_file in "${compose_files[@]}"; do
    is_managed=0
    for managed in "${MANAGED_COMPOSE_OVERLAYS[@]}"; do
      case "$compose_file" in
        "$managed"|"./$managed"|"$PWD/$managed") is_managed=1 ;;
      esac
    done
    [ "$is_managed" -eq 0 ] || continue
    compose_file_value+="${compose_file_value:+:}$compose_file"
  done
  for overlay in "$@"; do
    case ":$compose_file_value:" in
      *:"$overlay":*) ;;
      *) compose_file_value+="${compose_file_value:+:}$overlay" ;;
    esac
  done
  set_env_key COMPOSE_FILE "$compose_file_value"
  COMPOSE_FILE="$compose_file_value"
  export COMPOSE_FILE
}
persist_restore_compose_files() {
  set_env_key INSPECTFLOW_RESTORE_TARGET "$INSPECTFLOW_RESTORE_TARGET"
  persist_compose_files "$@"
}

restore_saved_deployment_files() {
  local saved_map original_path saved_path saved_proxy_path
  save_verify "$SAVE" || return 1
  saved_map="$(save_run "$SAVE/upgrade-compose-files" \
    cat "$SAVE/upgrade-compose-files")" || return 1
  saved_proxy_path="$(saved_read "$SAVE/upgrade-proxy-config-path")" || \
    return 1
  save_run "$SAVE/.env" test -f "$SAVE/.env" || return 1
  save_run "$SAVE/config" test -d "$SAVE/config" || return 1
  save_run "$SAVE/proxy.conf" test -f "$SAVE/proxy.conf" || return 1
  save_run "$SAVE/proxy.conf" test -n "$saved_proxy_path" || return 1
  while IFS="$(printf '\t')" read -r original_path saved_path; do
    if [ -z "$original_path" ] || [ -z "$saved_path" ]; then
      continue
    fi
    save_run "$SAVE/$saved_path" test -f "$SAVE/$saved_path" || {
      echo 'SAVE Compose 副本不存在，未還原部署檔' >&2
      return 1
    }
  done <<< "$saved_map"
  operator_copy "$SAVE/config" ./config || return 1
  while IFS="$(printf '\t')" read -r original_path saved_path; do
    if [ -z "$original_path" ] || [ -z "$saved_path" ]; then
      continue
    fi
    operator_install "$SAVE/$saved_path" "$original_path" || return 1
  done <<< "$saved_map"
  operator_install "$SAVE/.env" .env || return 1
  operator_install "$SAVE/proxy.conf" "$saved_proxy_path"
}
sync_image_ref() {
  local image_ref_tmp old_image_ref
  if ! printf '%s\n' "${SAVED_IMAGE_REF:-}" | \
    grep -Eq '^.+@sha256:[0-9a-f]{64}$'; then
    echo 'SAVE image digest 無效；不更新 image-ref.txt' >&2
    return 1
  fi
  image_ref_tmp="$(mktemp "$PWD/image-ref.txt.tmp.XXXXXXXX")" || return 1
  ( umask 077; printf '%s\n' "$SAVED_IMAGE_REF" > "$image_ref_tmp" )
  chmod 600 "$image_ref_tmp"
  if [ -e image-ref.txt ] || [ -L image-ref.txt ]; then
    if [ -L image-ref.txt ] || ! cmp -s "$image_ref_tmp" image-ref.txt; then
      old_image_ref="$(mktemp \
        "$PWD/image-ref.txt.previous.$(date -u +%Y%m%dT%H%M%SZ).XXXXXXXX")"
      mv -f image-ref.txt "$old_image_ref"
    fi
  fi
  if [ -e image-ref.txt ] && cmp -s "$image_ref_tmp" image-ref.txt; then
    rm -f "$image_ref_tmp"
  else
    mv -f "$image_ref_tmp" image-ref.txt
  fi
}
version_needs_new_tool() {
  awk -F. '{ exit !(($1 + 0) == 0 && ($2 + 0) < 8) }' <<EOF
$1
EOF
}
# 一般還原沿用實際部署清單；與日常 Compose 呼叫共用優先序。
deployment_compose_file_list() {
  local file_list="${COMPOSE_FILE:-}"
  if [ -z "$file_list" ] && [ -r .env ]; then
    file_list="$(sed -n 's/^COMPOSE_FILE=//p' .env | tail -n 1)" || return 1
  fi
  if [ -z "$file_list" ]; then
    file_list=compose.yaml
    if [ -f compose.override.yaml ]; then
      file_list="$file_list:compose.override.yaml"
    fi
  fi
  printf '%s\n' "$file_list"
}
compose_base() {
  local -a files=()
  local -a args=()
  local file_list file
  file_list="$(deployment_compose_file_list)" || return 1
  IFS=: read -r -a files <<< "$file_list"
  for file in "${files[@]}"; do args+=(-f "$file"); done
  docker compose "${args[@]}" "$@"
}
original() { compose_base "$@"; }
normal() {
  local file_list="${COMPOSE_FILE:-}"
  if [ -z "$file_list" ] && [ -r .env ]; then
    file_list="$(sed -n 's/^COMPOSE_FILE=//p' .env | tail -n 1)" || return 1
  fi
  case ":$file_list:" in
    *:compose.restore-layout.yaml:*) compose_base "$@" ;;
    *)
      if [ -n "${INSPECTFLOW_RESTORE_TARGET:-}" ] && \
        [ "${RESTORE_STAGE:-}" != complete ]; then
        compose_base -f compose.restore-layout.yaml "$@"
      else
        compose_base "$@"
      fi
      ;;
  esac
}
maintenance() {
  normal -f compose.restore-maintenance.yaml "$@"
}
restore_marker_state() {
  local marker_data="${1:-$INSPECTFLOW_RESTORE_TARGET/data}"
  local marker_relative="${2:-.restore-in-progress.json}"
  local volume_options=ro
  if [ "${INSPECTFLOW_SELINUX:-}" = ':z' ]; then volume_options=ro,z; fi
  docker run --rm --read-only --network none --user 999:999 \
    --volume "$marker_data:/marker:$volume_options" \
    --entrypoint python "$INSPECTFLOW_RESTORE_TOOL_IMAGE" -c \
    'import os, sys
try:
    os.stat(os.path.join("/marker", sys.argv[1]))
except FileNotFoundError:
    print("absent")
else:
    print("present")' "$marker_relative"
}

restore_state_path() {
  local project_dir="${1:-$PWD}"
  printf '%s/.inspectflow-restore-state.env\n' "$project_dir"
}
restore_state_write() {
  local state_path="$1" state_tmp
  if [ -L "$state_path" ]; then
    echo '固定還原狀態不得是符號連結' >&2
    return 1
  fi
  state_tmp="$(mktemp "${state_path}.tmp.XXXXXXXX")" || return 1
  if ! (
    umask 077
    printf 'RESTORE_SELECTION_FORMAT=%q\n' 1
    printf 'RESTORE_PURPOSE=%q\n' "${RESTORE_PURPOSE:-}"
    printf 'RESTORE_STAGE=%q\n' "${RESTORE_STAGE:-selected}"
    printf 'RESTORE_ACTIVE=%q\n' "${RESTORE_ACTIVE:-0}"
    printf 'INSPECTFLOW_RESTORE_TARGET=%q\n' \
      "${INSPECTFLOW_RESTORE_TARGET:-}"
    printf 'INSPECTFLOW_RESTORE_TEMP=%q\n' "${INSPECTFLOW_RESTORE_TEMP:-}"
    printf 'INSPECTFLOW_RESTORE_BACKUPS=%q\n' \
      "${INSPECTFLOW_RESTORE_BACKUPS:-}"
    printf 'INSPECTFLOW_UPGRADE_SAVE_PATH_FILE=%q\n' \
      "${INSPECTFLOW_UPGRADE_SAVE_PATH_FILE:-}"
    printf 'INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF=%q\n' \
      "${INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF:-}"
    printf 'SAVE=%q\n' "${SAVE:-}"
    printf 'SAVED_IMAGE_REF=%q\n' "${SAVED_IMAGE_REF:-}"
    printf 'NAME=%q\n' "${NAME:-}"
    printf 'BACKUP_DIR=%q\n' "${BACKUP_DIR:-}"
    printf 'BACKUP_VERSION=%q\n' "${BACKUP_VERSION:-}"
    printf 'BACKUP_CREATED_AT=%q\n' "${BACKUP_CREATED_AT:-}"
    printf 'RESTORE_ALLOW=%q\n' "${RESTORE_ALLOW:-}"
    printf 'INSPECTFLOW_RESTORE_TOOL_IMAGE=%q\n' \
      "${INSPECTFLOW_RESTORE_TOOL_IMAGE:-}"
  ) > "$state_tmp"; then
    rm -f "$state_tmp"
    return 1
  fi
  if ! chmod 600 "$state_tmp" || ! mv -f "$state_tmp" "$state_path"; then
    rm -f "$state_tmp"
    echo '無法原子保存還原選擇狀態' >&2
    return 1
  fi
  return 0
}
restore_state_load() {
  local state_path="${1:-$(restore_state_path "$PWD")}"
  local state_save state_image state_name state_version state_created
  if [ ! -f "$state_path" ] || [ -L "$state_path" ] || \
    [ ! -r "$state_path" ]; then
    echo '固定名稱的還原狀態不存在或不可讀，停止' >&2
    return 1
  fi
  # 此檔是本工具序列化的執行期狀態，
  # 不是可追蹤的程式庫來源。
  # shellcheck source=/dev/null
  if ! . "$state_path"; then
    echo '還原狀態無法載入，停止' >&2
    return 1
  fi
  if [ "${RESTORE_SELECTION_FORMAT:-}" != 1 ] || \
    [ -z "${INSPECTFLOW_RESTORE_TARGET:-}" ] || \
    [ -z "${INSPECTFLOW_RESTORE_TEMP:-}" ] || \
    [ -z "${INSPECTFLOW_RESTORE_BACKUPS:-}" ] || \
    [ -z "${NAME:-}" ] || [ -z "${BACKUP_DIR:-}" ] || \
    [ -z "${INSPECTFLOW_RESTORE_TOOL_IMAGE:-}" ]; then
    echo '還原狀態缺少必要欄位，停止' >&2
    return 1
  fi
  case "${RESTORE_PURPOSE:-}" in
    upgrade-copy|other) ;;
    *) echo '還原狀態的用途無效，停止' >&2; return 1 ;;
  esac
  case "${RESTORE_STAGE:-}" in
    selected|down|confirming|complete) ;;
    *) echo '還原狀態階段無效，停止' >&2; return 1 ;;
  esac
  case "${RESTORE_ACTIVE:-0}" in
    0|1) ;;
    *) echo '還原 target 啟用狀態無效，停止' >&2; return 1 ;;
  esac
  case "$INSPECTFLOW_RESTORE_TARGET" in
    /*) ;;
    *) echo '還原 target 不是絕對路徑，停止' >&2; return 1 ;;
  esac
  case "$INSPECTFLOW_RESTORE_TEMP:$INSPECTFLOW_RESTORE_BACKUPS" in
    /*:/*) ;;
    *) echo '還原 temp 或備份根目錄路徑無效，停止' >&2; return 1 ;;
  esac
  if [ -L "$INSPECTFLOW_RESTORE_TARGET" ] || \
    [ -L "$INSPECTFLOW_RESTORE_TARGET/data" ] || \
    [ -L "$INSPECTFLOW_RESTORE_TARGET/uploads" ] || \
    [ ! -d "$INSPECTFLOW_RESTORE_TARGET/data" ] || \
    [ ! -d "$INSPECTFLOW_RESTORE_TARGET/uploads" ] || \
    [ -L "$INSPECTFLOW_RESTORE_TEMP" ] || \
    [ ! -d "$INSPECTFLOW_RESTORE_TEMP" ]; then
    echo '還原 target 或 temp 路徑不符合預期，停止' >&2
    return 1
  fi
  if ! printf '%s\n' "$NAME" | \
    grep -Eq '^inspectflow-backup-[0-9]{8}T[0-9]{6}Z(-keep)?$'; then
    echo '還原狀態的備份名稱無效，停止' >&2
    return 1
  fi
  if [ "$BACKUP_DIR" != "$INSPECTFLOW_RESTORE_BACKUPS/$NAME" ]; then
    echo '還原狀態的備份路徑與名稱不符，停止' >&2
    return 1
  fi
  if ! printf '%s\n' "$INSPECTFLOW_RESTORE_TOOL_IMAGE" | \
    grep -Eq '^.+@sha256:[0-9a-f]{64}$'; then
    echo '還原狀態的工具 image digest 無效，停止' >&2
    return 1
  fi
  case "${RESTORE_ALLOW:-}" in
    ''|--allow-upgrade) ;;
    *) echo '還原狀態的升級許可旗標無效，停止' >&2; return 1 ;;
  esac
  if [ "$RESTORE_PURPOSE" != other ]; then
    state_save="$SAVE"
    state_image="$SAVED_IMAGE_REF"
    state_name="$NAME"
    state_version="$BACKUP_VERSION"
    state_created="$BACKUP_CREATED_AT"
    load_upgrade_save || return 1
    if [ "$state_save" != "$SAVE" ] || \
      [ "$state_name" != "$SAVED_BACKUP_NAME" ] || \
      [ "$state_image" != "$SAVED_IMAGE_REF" ] || \
      [ "$state_version" != "$SAVED_BACKUP_VERSION" ] || \
      [ "$state_created" != "$SAVED_BACKUP_CREATED_AT" ]; then
      echo '固定狀態與升級前 SAVE 不符，停止' >&2
      return 1
    fi
    if [ "$RESTORE_PURPOSE" = upgrade-copy ] && \
      [ "$INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF" != \
        "$INSPECTFLOW_RESTORE_TOOL_IMAGE" ]; then
      echo 'upgrade-copy 目標與還原工具 image 不符，停止' >&2
      return 1
    fi
  fi
  return 0
}
restore_state_require_empty_target() {
  # CHECK_ONLY 會在新資料目錄留下唯一的零位元活動鎖。
  local path found marker allow_lock
  for path in "$INSPECTFLOW_RESTORE_TARGET/data" \
    "$INSPECTFLOW_RESTORE_TARGET/uploads"; do
    allow_lock=no
    if [ "$path" = "$INSPECTFLOW_RESTORE_TARGET/data" ]; then
      allow_lock=yes
    fi
    marker="$path/.restore-active.lock"
    if [ "$allow_lock" = yes ]; then
      found="$(find "$path" -mindepth 1 -maxdepth 1 \
        ! -name .restore-active.lock -print -quit)" || {
        echo '無法檢查新 target 內容，停止' >&2
        return 1
      }
    else
      found="$(find "$path" -mindepth 1 -maxdepth 1 -print -quit)" || {
        echo '無法檢查新 target 內容，停止' >&2
        return 1
      }
    fi
    if [ -n "$found" ]; then
      echo 'target 已有內容；勿重複還原，保留舊 target 並明確選 new' >&2
      return 1
    fi
    if [ "$allow_lock" = yes ] && \
      { [ -e "$marker" ] || [ -L "$marker" ]; }; then
      if [ ! -f "$marker" ] || [ -L "$marker" ] || [ -s "$marker" ]; then
        echo 'target 的還原活動鎖不符合預期，停止' >&2
        return 1
      fi
    fi
  done
  return 0
}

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
# 核對實際 app 的資料來源，不能僅憑 Compose 可解析就宣告恢復。
runtime_app_mounts() {
  local container="$1" prefix
  prefix="$(docker_desktop_bind_prefix)" || return 1
  docker inspect "$container" --format '{{json .Mounts}}' | jq -cerS \
    --arg prefix "$prefix" \
    '[.[] | {type: .Type, target: .Destination,
      source: (if .Type == "bind" then
        (if ($prefix != "" and (.Source | startswith($prefix + "/")))
         then (.Source | ltrimstr($prefix)) else .Source end)
        else .Name end)}] | sort_by(.target)'
}
