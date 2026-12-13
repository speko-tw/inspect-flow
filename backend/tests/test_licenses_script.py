"""scripts/licenses.py 的測試：產生規則與 ``--check`` 的失敗情境。

用暫存的假專案（鎖定檔加已提交的清單）驗證；``--check`` 以子行程
執行，和 CI 的呼叫方式一致。
"""

import importlib.util
import json
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/licenses.py"

UV_LOCK = """\
version = 1

[[package]]
name = "inspect-flow-backend"
version = "0.0.0"
source = { virtual = "." }
dependencies = [
    { name = "alpha" },
    { name = "winonly", marker = "sys_platform == 'win32'" },
    { name = "pypyonly", marker = "implementation_name == 'pypy'" },
    { name = "linuxok", marker = "sys_platform == 'linux'" },
]

[package.dev-dependencies]
dev = [{ name = "devtool" }]

[[package]]
name = "alpha"
version = "1.0"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "winonly"
version = "2.0"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "pypyonly"
version = "3.0"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "linuxok"
version = "4.0"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "devtool"
version = "5.0"
source = { registry = "https://pypi.org/simple" }
"""


@pytest.fixture(name="lic")
def licenses_module() -> Iterator[ModuleType]:
    """每個測試載入一份全新的腳本模組，``configure`` 不會外溢到其他測試。"""
    spec = importlib.util.spec_from_file_location("licenses_script", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    yield module


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding="utf-8")


def make_project(root: Path, lic: ModuleType) -> dict[str, Any]:
    """建立一致的假專案，回傳已提交的清單內容供各測試改壞。"""
    write_json(
        root / "frontend/package-lock.json",
        {
            "packages": {
                "": {},
                "node_modules/left-pad": {"version": "1.0.0"},
                "node_modules/dev-tool": {"version": "9.0.0", "dev": True},
            }
        },
    )
    (root / "backend").mkdir()
    (root / "backend/uv.lock").write_text(UV_LOCK, encoding="utf-8")
    extra_text = "extra notice"
    write_json(
        root / "scripts/licenses-extra.json",
        {
            "schema_version": 1,
            "texts": {"note": extra_text},
            "packages": {"python:alpha": ["note"]},
        },
    )
    mit = lic._text_id("MIT text")
    extra = lic._text_id(extra_text)
    document = {
        "schema_version": 1,
        "packages": [
            {
                "ecosystem": "npm",
                "name": "left-pad",
                "version": "1.0.0",
                "license": "MIT",
                "texts": [mit],
            },
            {
                "ecosystem": "python",
                "name": "alpha",
                "version": "1.0",
                "license": "MIT",
                "texts": [mit, extra],
            },
            {
                "ecosystem": "python",
                "name": "linuxok",
                "version": "4.0",
                "license": "MIT",
                "texts": [mit],
            },
        ],
        "texts": {mit: "MIT text", extra: extra_text},
    }
    write_output(root, document)
    return document


def write_output(root: Path, document: dict[str, Any]) -> None:
    write_json(
        root / "frontend/src/support/licenses/third-party-licenses.json",
        document,
    )


def run_check(root: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(SCRIPT), "--check", "--root", str(root)],
        capture_output=True,
        check=False,
        text=True,
    )


def test_check_accepts_a_consistent_project(
    tmp_path: Path, lic: ModuleType
) -> None:
    make_project(tmp_path, lic)

    result = run_check(tmp_path)

    assert result.returncode == 0, result.stdout
    assert "OK (3 packages)" in result.stdout


def test_check_fails_when_the_list_has_an_extra_package(
    tmp_path: Path, lic: ModuleType
) -> None:
    document = make_project(tmp_path, lic)
    document["packages"].append(
        {
            "ecosystem": "npm",
            "name": "ghost",
            "version": "1.0.0",
            "license": "MIT",
            "texts": [lic._text_id("MIT text")],
        }
    )
    write_output(tmp_path, document)

    result = run_check(tmp_path)

    assert result.returncode == 1
    assert "not in the lockfile: npm ghost 1.0.0" in result.stdout


def test_check_fails_when_the_list_is_missing_a_package(
    tmp_path: Path, lic: ModuleType
) -> None:
    document = make_project(tmp_path, lic)
    document["packages"] = [
        p for p in document["packages"] if p["name"] != "left-pad"
    ]
    write_output(tmp_path, document)

    result = run_check(tmp_path)

    assert result.returncode == 1
    assert "missing from the list: npm left-pad 1.0.0" in result.stdout


def test_check_fails_on_a_version_mismatch(
    tmp_path: Path, lic: ModuleType
) -> None:
    document = make_project(tmp_path, lic)
    document["packages"][1]["version"] = "0.9"
    write_output(tmp_path, document)

    result = run_check(tmp_path)

    assert result.returncode == 1
    assert "missing from the list: python alpha 1.0" in result.stdout
    assert "not in the lockfile: python alpha 0.9" in result.stdout


def test_check_fails_on_a_dangling_text_id(
    tmp_path: Path, lic: ModuleType
) -> None:
    document = make_project(tmp_path, lic)
    document["packages"][0]["texts"] = ["deadbeef0000"]
    write_output(tmp_path, document)

    result = run_check(tmp_path)

    assert result.returncode == 1
    assert "left-pad: unknown text id deadbeef0000" in result.stdout


def test_check_fails_when_a_package_has_no_license_or_text(
    tmp_path: Path, lic: ModuleType
) -> None:
    document = make_project(tmp_path, lic)
    document["packages"][0]["license"] = ""
    document["packages"][2]["texts"] = []
    write_output(tmp_path, document)

    result = run_check(tmp_path)

    assert result.returncode == 1
    assert "left-pad: no license identifier" in result.stdout
    assert "linuxok: no license text" in result.stdout


def test_check_fails_when_an_extra_notice_is_not_applied(
    tmp_path: Path, lic: ModuleType
) -> None:
    document = make_project(tmp_path, lic)
    document["packages"][1]["texts"] = [lic._text_id("MIT text")]
    write_output(tmp_path, document)

    result = run_check(tmp_path)

    assert result.returncode == 1
    assert "python:alpha: extra notice 'note' is not applied" in result.stdout


def test_check_fails_when_the_extra_file_is_missing(
    tmp_path: Path, lic: ModuleType
) -> None:
    make_project(tmp_path, lic)
    (tmp_path / "scripts/licenses-extra.json").unlink()

    result = run_check(tmp_path)

    assert result.returncode == 1
    assert "licenses-extra.json is missing" in result.stderr


def entry(**overrides: Any) -> dict[str, Any]:
    base = {
        "ecosystem": "npm",
        "name": "left-pad",
        "version": "1.0.0",
        "license": "MIT",
        "url": None,
        "texts": ["MIT text"],
    }
    return base | overrides


def test_build_document_rejects_a_missing_license(lic: ModuleType) -> None:
    with pytest.raises(lic.LicenseError, match="no license identifier"):
        lic.build_document([entry(license="")])


def test_build_document_rejects_a_missing_license_text(
    lic: ModuleType,
) -> None:
    with pytest.raises(lic.LicenseError, match="no license text"):
        lic.build_document([entry(texts=[])])


def test_build_document_rejects_an_extra_for_an_unknown_package(
    lic: ModuleType,
) -> None:
    extras = ({"note": "x"}, {"python:ghost": ["note"]})

    with pytest.raises(lic.LicenseError, match="python:ghost"):
        lic.build_document([entry()], extras)


def test_build_document_appends_extra_notices_and_dedupes(
    lic: ModuleType,
) -> None:
    extras = (
        {"note": "extra", "same": "MIT text"},
        {"npm:left-pad": ["note", "same"]},
    )

    document = lic.build_document([entry()], extras)

    package = document["packages"][0]
    assert package["texts"] == [
        lic._text_id("MIT text"),
        lic._text_id("extra"),
    ]
    assert set(document["texts"].values()) == {"MIT text", "extra"}


def write_lock(root: Path, lic: ModuleType) -> None:
    lic.configure(root)
    (root / "backend").mkdir(exist_ok=True)
    (root / "backend/uv.lock").write_text(UV_LOCK, encoding="utf-8")


def test_runtime_closure_skips_windows_only_and_pypy_edges(
    tmp_path: Path, lic: ModuleType
) -> None:
    write_lock(tmp_path, lic)

    assert lic.python_runtime_packages() == {"alpha": "1.0", "linuxok": "4.0"}


def test_runtime_closure_without_packaging_still_skips_windows_only(
    tmp_path: Path, lic: ModuleType, monkeypatch: pytest.MonkeyPatch
) -> None:
    write_lock(tmp_path, lic)
    monkeypatch.setattr(lic, "Marker", None)

    closure = lic.python_runtime_packages()

    # 沒有 packaging 時只認 Windows 專屬寫法，其他 marker 一律保留。
    assert "winonly" not in closure
    assert {"alpha", "linuxok", "pypyonly"} <= set(closure)
