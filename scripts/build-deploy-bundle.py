#!/usr/bin/env python3
"""建立部署腳本壓縮檔與對應的 SHA-256 校驗檔。"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import os
import stat
import sys
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SCRIPTS_DIR = ROOT / "scripts" / "deploy"
SCRIPT_NAMES = (
    "restore-functions.sh",
    "backup-before-upgrade.sh",
    "select-restore.sh",
    "return-to-old-site.sh",
    "upgrade-site.sh",
)
BUNDLE_NAME = "deploy-scripts.tar.gz"
CHECKSUM_NAME = f"{BUNDLE_NAME}.sha256"


class BundleError(Exception):
    """必要腳本缺漏或格式不符時回報錯誤。"""


def read_scripts(scripts_dir: Path) -> dict[str, bytes]:
    """只讀取白名單內的一般檔案，避免打包符號連結。"""
    if not scripts_dir.is_dir():
        raise BundleError("deployment scripts directory is missing")

    contents = {}
    for name in SCRIPT_NAMES:
        path = scripts_dir / name
        try:
            mode = path.lstat().st_mode
        except FileNotFoundError:
            raise BundleError(f"missing required script: {name}") from None
        if stat.S_ISLNK(mode):
            raise BundleError(f"required script must not be a symlink: {name}")
        if not stat.S_ISREG(mode):
            raise BundleError(f"required script is not a regular file: {name}")
        try:
            contents[name] = path.read_bytes()
        except OSError as error:
            raise BundleError(
                f"cannot read required script: {name}"
            ) from error
    return contents


def build_archive(scripts_dir: Path) -> bytes:
    """固定成員中繼資料，讓相同輸入產生相同壓縮檔。"""
    contents = read_scripts(scripts_dir)
    output = io.BytesIO()
    with gzip.GzipFile(
        fileobj=output, mode="wb", filename="", mtime=0
    ) as compressed:
        with tarfile.open(
            fileobj=compressed, mode="w", format=tarfile.USTAR_FORMAT
        ) as archive:
            for name in SCRIPT_NAMES:
                data = contents[name]
                member = tarfile.TarInfo(f"scripts/deploy/{name}")
                member.size = len(data)
                member.mode = 0o755
                member.mtime = 0
                member.uid = 0
                member.gid = 0
                member.uname = ""
                member.gname = ""
                archive.addfile(member, io.BytesIO(data))
    return output.getvalue()


def write_atomic(path: Path, contents: bytes) -> None:
    """先完整寫入暫存檔，再取代目的檔。"""
    descriptor, temp_name = tempfile.mkstemp(
        prefix=f".{path.name}.", dir=path.parent
    )
    try:
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(contents)
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(temp_name, 0o644)
        os.replace(temp_name, path)
    except OSError:
        try:
            os.unlink(temp_name)
        except FileNotFoundError:
            pass
        raise


def create_bundle(scripts_dir: Path, output_dir: Path) -> tuple[Path, Path]:
    """寫入固定成員的壓縮檔與 sha256sum 相容校驗檔。"""
    bundle = build_archive(scripts_dir)
    digest = hashlib.sha256(bundle).hexdigest()
    checksum = f"{digest}  {BUNDLE_NAME}\n".encode("ascii")
    output_dir.mkdir(parents=True, exist_ok=True)
    bundle_path = output_dir / BUNDLE_NAME
    checksum_path = output_dir / CHECKSUM_NAME
    write_atomic(bundle_path, bundle)
    write_atomic(checksum_path, checksum)
    return bundle_path, checksum_path


def main(argv: list[str] | None = None) -> int:
    """解析命令列參數並產生部署腳本發版資產。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument(
        "--scripts-dir", type=Path, default=DEFAULT_SCRIPTS_DIR
    )
    args = parser.parse_args(argv)
    try:
        bundle_path, checksum_path = create_bundle(
            args.scripts_dir, args.output_dir
        )
    except (BundleError, OSError) as error:
        print(f"deploy bundle failed: {error}", file=sys.stderr)
        return 1

    bundle_size = bundle_path.stat().st_size
    digest = hashlib.sha256(bundle_path.read_bytes()).hexdigest()
    print(f"bundle={BUNDLE_NAME} bytes={bundle_size} sha256={digest}")
    print(f"checksum={CHECKSUM_NAME}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
