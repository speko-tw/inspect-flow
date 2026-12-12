"""Build and verify the third-party license list shown on the support page.

SUP-R44: the list is generated from the lockfiles and the installed
package metadata, never written by hand. It covers the runtime
dependency closure only (frontend ``package-lock.json`` entries that are
not dev-only, backend ``uv.lock`` packages reachable from the project's
non-dev dependencies); dev tools are not shipped in the image.

Two modes, both run from ``backend/`` so the locked virtualenv is used:

* default: read ``frontend/node_modules`` and the backend virtualenv,
  then write ``frontend/src/support/licenses/third-party-licenses.json``
  (``make licenses``).
* ``--check``: lockfiles only, no install needed. Fails when the
  committed list and the lockfiles disagree on the package set
  (``make check-licenses``, part of ``make check``). Texts are not
  compared: wheels for other platforms can bundle different notices.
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

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend"
BACKEND = ROOT / "backend"
OUTPUT = (
    FRONTEND / "src" / "support" / "licenses" / "third-party-licenses.json"
)
SCHEMA_VERSION = 1
BACKEND_PROJECT = "inspect-flow-backend"

# The image is Linux; an edge that only applies on Windows is not part
# of what ships, and its package is never installed to read metadata.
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
    """A problem the caller can fix; printed without a traceback."""


def _canonical(name: str) -> str:
    """PEP 503 normalized name."""
    return re.sub(r"[-_.]+", "-", name).lower()


def _https_url(value: object) -> str | None:
    """Return a clean https URL, or None when it is not usable."""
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
    """Map (name, version) to the package directory, runtime only."""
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


def python_runtime_packages() -> dict[str, str]:
    """Map canonical name to version for the backend runtime closure."""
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
            if dep.get("marker") in WINDOWS_ONLY_MARKERS:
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
    # Older packages do not declare License-File; take what they ship.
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


# ---- output -------------------------------------------------------------


def build_document(entries: list[Entry]) -> dict[str, object]:
    """Deduplicate license texts by content and assemble the document."""
    store: dict[str, str] = {}
    packages: list[dict[str, object]] = []
    for entry in entries:
        name = str(entry["name"])
        if not entry["license"]:
            raise LicenseError(f"{name}: no license identifier found")
        texts: Any = entry.pop("texts")
        if not texts:
            raise LicenseError(f"{name}: no license text file found")
        ids: list[str] = []
        for text in texts:
            text_id = hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]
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
    document = build_document(npm_entries() + python_entries())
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
    problems: list[str] = []
    if document.get("schema_version") != SCHEMA_VERSION:
        problems.append("schema_version does not match this script")
    actual: set[tuple[str, str, str]] = set()
    used: set[str] = set()
    for package in document.get("packages", []):
        name = str(package["name"])
        key = (
            package["ecosystem"],
            _canonical(name) if package["ecosystem"] == "python" else name,
            package["version"],
        )
        actual.add(key)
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
    args = parser.parse_args(argv)
    try:
        return check() if args.check else generate()
    except LicenseError as error:
        print(f"licenses: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
