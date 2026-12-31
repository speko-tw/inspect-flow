"""部署腳本 bundle 的成員、內容、權限與 checksum 契約。"""

from __future__ import annotations

import hashlib
import importlib.util
import sys
import tarfile
from pathlib import Path
from types import ModuleType

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/build-deploy-bundle.py"
SCRIPT_NAMES = (
    "restore-functions.sh",
    "backup-before-upgrade.sh",
    "select-restore.sh",
    "return-to-old-site.sh",
    "upgrade-site.sh",
)


def load_generator() -> ModuleType:
    spec = importlib.util.spec_from_file_location("deploy_bundle", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    # 測試匯入不應在 scripts/ 產生未追蹤的 bytecode。
    previous = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    try:
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = previous
    return module


def make_scripts(directory: Path) -> dict[str, bytes]:
    directory.mkdir()
    contents = {
        name: f"#!/usr/bin/env bash\n# synthetic fixture: {name}\n".encode()
        for name in SCRIPT_NAMES
    }
    for name, content in contents.items():
        path = directory / name
        path.write_bytes(content)
        path.chmod(0o755)
    return contents


def test_bundle_has_only_expected_script_members_and_contents(
    tmp_path: Path,
) -> None:
    module = load_generator()
    scripts = tmp_path / "scripts"
    contents = make_scripts(scripts)

    bundle_path, _ = module.create_bundle(scripts, tmp_path / "out")

    with tarfile.open(bundle_path, "r:gz") as archive:
        members = archive.getmembers()
        assert [member.name for member in members] == [
            f"scripts/deploy/{name}" for name in SCRIPT_NAMES
        ]
        assert all(
            member.isfile() and member.mode == 0o755 for member in members
        )
        extracted = {}
        for member in members:
            stream = archive.extractfile(member)
            assert stream is not None
            extracted[Path(member.name).name] = stream.read()
        assert extracted == contents


def test_bundle_checksum_matches_written_archive(tmp_path: Path) -> None:
    module = load_generator()
    scripts = tmp_path / "scripts"
    make_scripts(scripts)

    bundle_path, checksum_path = module.create_bundle(
        scripts, tmp_path / "out"
    )

    digest = hashlib.sha256(bundle_path.read_bytes()).hexdigest()
    assert checksum_path.read_text(encoding="ascii") == (
        f"{digest}  {bundle_path.name}\n"
    )


def test_missing_script_fails_without_writing_partial_outputs(
    tmp_path: Path,
) -> None:
    module = load_generator()
    scripts = tmp_path / "scripts"
    make_scripts(scripts)
    (scripts / "upgrade-site.sh").unlink()
    output = tmp_path / "out"

    with pytest.raises(module.BundleError, match="upgrade-site.sh"):
        module.create_bundle(scripts, output)

    assert not output.exists()


def test_symlinked_script_is_rejected(tmp_path: Path) -> None:
    module = load_generator()
    scripts = tmp_path / "scripts"
    make_scripts(scripts)
    target = tmp_path / "outside.sh"
    target.write_text("synthetic external file\n", encoding="utf-8")
    source = scripts / "upgrade-site.sh"
    source.unlink()
    source.symlink_to(target)
    output = tmp_path / "out"

    with pytest.raises(module.BundleError, match="upgrade-site.sh"):
        module.create_bundle(scripts, output)

    assert not output.exists()
