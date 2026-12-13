"""產生並檢查支援頁顯示的第三方開源授權清單。

SUP-R44：清單由鎖定檔與已安裝套件的 metadata 產生，不手寫。範圍只含
執行期依賴（前端 ``package-lock.json`` 中非 dev 的套件、後端 ``uv.lock``
從專案非 dev 依賴往下的閉包）；開發工具不會進映像，所以不列。

兩種模式，都要在 ``backend/`` 執行，才會用到鎖定的虛擬環境：

* 預設：讀 ``frontend/node_modules`` 與後端虛擬環境，把結果寫到
  ``frontend/src/support/licenses/third-party-licenses.json``
  （``make licenses``）。
* ``--check``：只讀鎖定檔與已提交的檔案，不需要安裝。套件集合、版本、
  授權欄位、全文與手維護的額外聲明（``scripts/licenses-extra.json``）
  任一項與鎖定檔不一致就失敗（``make check-licenses``，併入
  ``make check``）。不比對全文內容，因為不同平台的 wheel 可能附不同的
  第三方聲明。

``--root`` 讓測試指向暫存的假專案；一般使用不必給。
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.metadata as importlib_metadata
import json
import re
import sys
import tomllib
from pathlib import Path
from typing import Any

try:
    # packaging 是開發相依（pytest 帶進來），本腳本只在開發環境執行；
    # 缺少時退回只排除 Windows 專屬邊的簡化判斷。
    from packaging.markers import Marker
except ImportError:  # pragma: no cover - 環境不一定有 packaging
    Marker = None  # type: ignore[assignment,misc]

# 路徑集中在這裡，``configure`` 可以換掉（測試與 ``--root``）。
ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend"
BACKEND = ROOT / "backend"
OUTPUT = (
    FRONTEND / "src" / "support" / "licenses" / "third-party-licenses.json"
)
EXTRA = ROOT / "scripts" / "licenses-extra.json"
SCHEMA_VERSION = 1
BACKEND_PROJECT = "inspect-flow-backend"

# 映像是 Linux／CPython 3.12：求值依賴的 marker 時固定用這組環境，
# 讓結果不隨執行的機器而變。
TARGET_ENVIRONMENT = {
    "extra": "",
    "implementation_name": "cpython",
    "os_name": "posix",
    "platform_machine": "x86_64",
    "platform_python_implementation": "CPython",
    "platform_system": "Linux",
    "python_full_version": "3.12.0",
    "python_version": "3.12",
    "sys_platform": "linux",
}

# 沒有 packaging 時的後備：只認得這幾種 Windows 專屬寫法。
WINDOWS_ONLY_MARKERS = {
    "sys_platform == 'win32'",
    "platform_system == 'Windows'",
    "os_name == 'nt'",
}

LICENSE_FILE_RE = re.compile(
    r"^(licen[sc]es?|copying|notice)([._-].*)?$", re.IGNORECASE
)
NOT_A_LICENSE_RE = re.compile(r"^authors?([._-].*)?$", re.IGNORECASE)
CLASSIFIER_PREFIX = "License :: OSI Approved :: "

Entry = dict[str, object]


class LicenseError(Exception):
    """使用者能自己修的問題；只印訊息，不印 traceback。"""


def configure(root: Path) -> None:
    """把所有路徑改指向另一個專案根目錄（測試與 ``--root`` 用）。"""
    global ROOT, FRONTEND, BACKEND, OUTPUT, EXTRA
    ROOT = root
    FRONTEND = root / "frontend"
    BACKEND = root / "backend"
    OUTPUT = (
        FRONTEND / "src" / "support" / "licenses" / "third-party-licenses.json"
    )
    EXTRA = root / "scripts" / "licenses-extra.json"


def _canonical(name: str) -> str:
    """PEP 503 正規化後的套件名。"""
    return re.sub(r"[-_.]+", "-", name).lower()


def _https_url(value: object) -> str | None:
    """回傳整理過的 https 網址；不能用就回 None。"""
    if not isinstance(value, str):
        return None
    url = value.strip()
    url = re.sub(r"^git\+", "", url)
    url = re.sub(r"^git://", "https://", url)
    url = re.sub(r"^ssh://git@", "https://", url)
    url = re.sub(r"\.git$", "", url)
    if not url.startswith("https://") or " " in url:
        return None
    return url


def _read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace").strip()


# ---- npm ----------------------------------------------------------------


def npm_runtime_packages() -> dict[tuple[str, str], str]:
    """回傳 {(名稱, 版本): lockfile 內的路徑}，只含執行期套件。"""
    lock_path = FRONTEND / "package-lock.json"
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    found: dict[tuple[str, str], str] = {}
    for key, value in lock["packages"].items():
        if key == "" or value.get("link"):
            continue
        if value.get("dev") or value.get("devOptional"):
            continue
        name = key.rsplit("node_modules/", 1)[1]
        found[(name, value["version"])] = key
    return found


def _npm_license(meta: dict[str, Any], name: str) -> str:
    value = meta.get("license")
    if isinstance(value, dict):
        value = value.get("type")
    if not value and isinstance(meta.get("licenses"), list):
        kinds = [
            item.get("type")
            for item in meta["licenses"]
            if isinstance(item, dict)
        ]
        value = " OR ".join(kind for kind in kinds if kind)
    if not isinstance(value, str) or not value.strip():
        raise LicenseError(f"npm {name}: package.json has no license")
    return value.strip()


def npm_entries() -> list[Entry]:
    entries: list[Entry] = []
    for (name, version), key in sorted(npm_runtime_packages().items()):
        package_dir = FRONTEND / key
        manifest = package_dir / "package.json"
        if not manifest.is_file():
            raise LicenseError(
                f"{manifest} is missing; run 'make setup-frontend' first"
            )
        meta = json.loads(manifest.read_text(encoding="utf-8"))
        if meta.get("version") != version:
            raise LicenseError(
                f"npm {name}: installed {meta.get('version')} but the "
                f"lockfile says {version}; run 'make setup-frontend'"
            )
        repository = meta.get("repository")
        if isinstance(repository, dict):
            repository = repository.get("url")
        texts = [
            _read_text(path)
            for path in sorted(package_dir.iterdir())
            if path.is_file()
            and LICENSE_FILE_RE.match(path.name)
            and not NOT_A_LICENSE_RE.match(path.name)
        ]
        entries.append(
            {
                "ecosystem": "npm",
                "name": name,
                "version": version,
                "license": _npm_license(meta, name),
                "url": _https_url(meta.get("homepage"))
                or _https_url(repository),
                "texts": [text for text in texts if text],
            }
        )
    return entries


# ---- Python -------------------------------------------------------------


def _marker_applies(marker: str | None) -> bool:
    """依賴邊的 marker 在目標環境（Linux、CPython 3.12）是否成立。"""
    if not marker:
        return True
    if Marker is None:
        return marker not in WINDOWS_ONLY_MARKERS
    return bool(Marker(marker).evaluate(TARGET_ENVIRONMENT))


def python_runtime_packages() -> dict[str, str]:
    """回傳後端執行期閉包的 {正規化名稱: 版本}。"""
    lock = tomllib.loads((BACKEND / "uv.lock").read_text(encoding="utf-8"))
    packages = {_canonical(p["name"]): p for p in lock["package"]}

    def edges(package: Any, extras: tuple[str, ...]) -> list[Any]:
        found = list(package.get("dependencies", []))
        optional = package.get("optional-dependencies", {})
        for extra in extras:
            found += optional.get(extra, [])
        return found

    closure: dict[str, str] = {}
    seen: set[tuple[str, tuple[str, ...]]] = set()
    stack = [(_canonical(BACKEND_PROJECT), ())]
    while stack:
        name, extras = stack.pop()
        if (name, extras) in seen:
            continue
        seen.add((name, extras))
        package = packages[name]
        if name != _canonical(BACKEND_PROJECT):
            closure[name] = package["version"]
        for dep in edges(package, extras):
            if not _marker_applies(dep.get("marker")):
                continue
            stack.append(
                (_canonical(str(dep["name"])), tuple(dep.get("extra", [])))
            )
    return closure


def _python_license(meta: importlib_metadata.PackageMetadata) -> str:
    expression = meta.get("License-Expression")
    if expression:
        return expression.strip()
    value = (meta.get("License") or "").strip()
    if value and "\n" not in value and len(value) <= 80:
        return value
    for classifier in meta.get_all("Classifier") or []:
        if classifier.startswith(CLASSIFIER_PREFIX):
            return classifier.removeprefix(CLASSIFIER_PREFIX)
    return ""


def _python_url(meta: importlib_metadata.PackageMetadata) -> str | None:
    urls: dict[str, str] = {}
    for item in meta.get_all("Project-URL") or []:
        label, _, url = item.partition(",")
        urls[label.strip().lower()] = url.strip()
    for label in ("homepage", "source", "repository", "source code"):
        if (url := _https_url(urls.get(label))) is not None:
            return url
    return _https_url(meta.get("Home-page"))


def _python_texts(dist: importlib_metadata.Distribution) -> list[str]:
    meta = dist.metadata
    declared = [
        name
        for name in meta.get_all("License-File") or []
        if not NOT_A_LICENSE_RE.match(Path(name).name)
    ]
    files = list(dist.files or [])
    texts: list[str] = []
    for name in declared:
        for file in files:
            parts = file.parts
            if not parts[0].endswith(".dist-info"):
                continue
            relative = "/".join(parts[1:]).removeprefix("licenses/")
            if relative == name:
                texts.append(_read_text(Path(str(dist.locate_file(file)))))
                break
    if texts:
        return texts
    # 舊套件沒有宣告 License-File，就取它實際附的授權檔。
    for file in files:
        parts = file.parts
        if (
            parts[0].endswith(".dist-info")
            and LICENSE_FILE_RE.match(parts[-1])
            and not NOT_A_LICENSE_RE.match(parts[-1])
        ):
            texts.append(_read_text(Path(str(dist.locate_file(file)))))
    return texts


def python_entries() -> list[Entry]:
    entries: list[Entry] = []
    for name, version in sorted(python_runtime_packages().items()):
        try:
            dist = importlib_metadata.distribution(name)
        except importlib_metadata.PackageNotFoundError:
            raise LicenseError(
                f"python {name} is not installed; run "
                "'make setup-backend' first"
            ) from None
        if dist.version != version:
            raise LicenseError(
                f"python {name}: installed {dist.version} but uv.lock "
                f"says {version}; run 'make setup-backend'"
            )
        entries.append(
            {
                "ecosystem": "python",
                "name": dist.metadata["Name"],
                "version": version,
                "license": _python_license(dist.metadata),
                "url": _python_url(dist.metadata),
                "texts": [t for t in _python_texts(dist) if t],
            }
        )
    return entries


# ---- 額外聲明 -----------------------------------------------------------


def load_extras() -> tuple[dict[str, str], dict[str, list[str]]]:
    """讀手維護的額外聲明：({文字鍵: 全文}, {"生態系:套件": [文字鍵]})。

    LGPL 要求隨附 GPL 全文與使用聲明、wheel 內打包的原生函式庫也要
    列出授權，這些不在套件 metadata 裡，所以放在
    ``scripts/licenses-extra.json``，產生時疊到對應套件的授權全文後面。
    """
    if not EXTRA.is_file():
        raise LicenseError(f"{EXTRA} is missing")
    data = json.loads(EXTRA.read_text(encoding="utf-8"))
    if data.get("schema_version") != SCHEMA_VERSION:
        raise LicenseError(f"{EXTRA}: schema_version does not match")
    texts = data.get("texts", {})
    packages = data.get("packages", {})
    for key, names in packages.items():
        for name in names:
            if not texts.get(name):
                raise LicenseError(f"{EXTRA}: {key} uses unknown text {name}")
    return texts, packages


def _text_id(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]


def _package_key(ecosystem: str, name: str) -> str:
    return f"{ecosystem}:{_canonical(name) if ecosystem == 'python' else name}"


# ---- 輸出 ---------------------------------------------------------------


def build_document(
    entries: list[Entry],
    extras: tuple[dict[str, str], dict[str, list[str]]] | None = None,
) -> dict[str, object]:
    """依內容去重授權全文並組成輸出文件；額外聲明疊在各套件之後。"""
    extra_texts, extra_packages = extras or ({}, {})
    known = {
        _package_key(str(e["ecosystem"]), str(e["name"])) for e in entries
    }
    for key in extra_packages:
        if key not in known:
            raise LicenseError(
                f"licenses-extra.json: {key} is not in the list"
            )
    store: dict[str, str] = {}
    packages: list[dict[str, object]] = []
    for entry in entries:
        name = str(entry["name"])
        if not entry["license"]:
            raise LicenseError(f"{name}: no license identifier found")
        texts: Any = entry.pop("texts")
        if not texts:
            raise LicenseError(f"{name}: no license text file found")
        key = _package_key(str(entry["ecosystem"]), name)
        texts = list(texts) + [
            extra_texts[ref] for ref in extra_packages.get(key, [])
        ]
        ids: list[str] = []
        for text in texts:
            text_id = _text_id(text)
            store[text_id] = text
            if text_id not in ids:
                ids.append(text_id)
        item = {key: value for key, value in entry.items() if value}
        item["texts"] = ids
        packages.append(item)
    packages.sort(key=lambda p: (str(p["ecosystem"]), str(p["name"]).lower()))
    return {
        "schema_version": SCHEMA_VERSION,
        "packages": packages,
        "texts": dict(sorted(store.items())),
    }


def generate() -> int:
    document = build_document(npm_entries() + python_entries(), load_extras())
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(
        json.dumps(document, ensure_ascii=False, indent=1) + "\n",
        encoding="utf-8",
    )
    packages: Any = document["packages"]
    counts: dict[str, int] = {}
    for package in packages:
        counts[package["ecosystem"]] = counts.get(package["ecosystem"], 0) + 1
    print(f"wrote {OUTPUT.relative_to(ROOT)}: {counts}")
    return 0


def check() -> int:
    expected = {("npm", n, v) for n, v in npm_runtime_packages()}
    expected |= {
        ("python", n, v) for n, v in python_runtime_packages().items()
    }
    if not OUTPUT.is_file():
        print(f"{OUTPUT.relative_to(ROOT)} is missing; run 'make licenses'")
        return 1
    document = json.loads(OUTPUT.read_text(encoding="utf-8"))
    extra_texts, extra_packages = load_extras()
    problems: list[str] = []
    if document.get("schema_version") != SCHEMA_VERSION:
        problems.append("schema_version does not match this script")
    actual: set[tuple[str, str, str]] = set()
    used: set[str] = set()
    committed_texts: dict[str, list[str]] = {}
    for package in document.get("packages", []):
        name = str(package["name"])
        key = (
            package["ecosystem"],
            _canonical(name) if package["ecosystem"] == "python" else name,
            package["version"],
        )
        actual.add(key)
        committed_texts[_package_key(package["ecosystem"], name)] = (
            package.get("texts", [])
        )
        if not package.get("license"):
            problems.append(f"{name}: no license identifier")
        if not package.get("texts"):
            problems.append(f"{name}: no license text")
        for text_id in package.get("texts", []):
            used.add(text_id)
            if text_id not in document.get("texts", {}):
                problems.append(f"{name}: unknown text id {text_id}")
    for ecosystem, name, version in sorted(expected - actual):
        problems.append(f"missing from the list: {ecosystem} {name} {version}")
    for ecosystem, name, version in sorted(actual - expected):
        problems.append(f"not in the lockfile: {ecosystem} {name} {version}")
    for text_id in sorted(set(document.get("texts", {})) - used):
        problems.append(f"unreferenced text {text_id}")
    for key, refs in sorted(extra_packages.items()):
        if key not in committed_texts:
            problems.append(f"licenses-extra.json: {key} is not in the list")
            continue
        for ref in refs:
            if _text_id(extra_texts[ref]) not in committed_texts[key]:
                problems.append(f"{key}: extra notice '{ref}' is not applied")
    if problems:
        print("third-party license list is out of sync with the lockfiles:")
        for problem in problems:
            print(f"  - {problem}")
        print("Run 'make licenses' and commit the result.")
        return 1
    print(f"third-party license list OK ({len(actual)} packages)")
    return 0


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--check",
        action="store_true",
        help="compare the committed list with the lockfiles only",
    )
    parser.add_argument("--root", type=Path, help="project root (tests only)")
    args = parser.parse_args(argv)
    if args.root is not None:
        configure(args.root.resolve())
    try:
        return check() if args.check else generate()
    except LicenseError as error:
        print(f"licenses: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
