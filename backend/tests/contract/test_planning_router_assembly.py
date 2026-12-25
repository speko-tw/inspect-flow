"""Guard the planning router assembly (zero-behavior-change split, #1303).

The planning routes are registered on one shared ``router`` from
``inspection_planning_common``; the facade ``inspection_planning``
imports every route module in a fixed order. A module that is not
imported by the facade is silently never mounted, so this test fails
on that, pins the route order, and checks for import cycles.
"""

import ast
import subprocess
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).parents[2]
API_DIR = BACKEND / "app" / "api" / "v1"
FACADE = "inspection_planning"
COMMON = "inspection_planning_common"

# (method, path) in registration order. The order is what OpenAPI and
# ``app.auth.access`` see, and what matching uses for overlapping paths.
EXPECTED_ROUTES = [
    ("GET", "/projects/{project_id}/inspection-plans"),
    ("POST", "/projects/{project_id}/inspection-plans"),
    ("GET", "/projects/{project_id}/zones"),
    ("POST", "/projects/{project_id}/zones"),
    ("PATCH", "/projects/{project_id}/zones/{zone_id}"),
    ("DELETE", "/projects/{project_id}/zones/{zone_id}"),
    ("GET", "/inspection-plans/{plan_id}"),
    ("PATCH", "/inspection-plans/{plan_id}"),
    ("POST", "/inspection-plans/{plan_id}/tasks"),
    ("GET", "/inspection-plans/{plan_id}/tasks"),
    ("GET", "/projects/{project_id}/inspection-tasks"),
    (
        "GET",
        "/projects/{project_id}/inspection-items/"
        "{project_inspection_item_id}/tasks",
    ),
    ("GET", "/projects/{project_id}/inspection-task-assignees"),
    ("POST", "/inspection-tasks/{task_id}:dispatch"),
    ("GET", "/field/inspection-tasks"),
    ("GET", "/field/inspection-tasks/{task_id}"),
    ("POST", "/inspection-tasks/{task_id}:assign"),
    ("POST", "/inspection-tasks/{task_id}:start"),
    ("POST", "/inspection-tasks/{task_id}:complete"),
    ("GET", "/inspection-tasks/{task_id}/inspector-candidates"),
    ("DELETE", "/inspection-tasks/{task_id}"),
    ("POST", "/inspection-tasks/{task_id}:cancel"),
    ("POST", "/inspection-tasks/{task_id}:restore"),
    ("PATCH", "/inspection-tasks/{task_id}"),
    ("PUT", "/inspection-tasks/{task_id}/items"),
    ("GET", "/inspection-tasks/{task_id}"),
    ("POST", "/inspection-plans/{plan_id}:archive"),
    ("POST", "/inspection-plans/{plan_id}:unarchive"),
    ("POST", "/projects/{project_id}/inspection-items"),
    (
        "PATCH",
        "/projects/{project_id}/inspection-items/{project_inspection_item_id}",
    ),
    (
        "DELETE",
        "/projects/{project_id}/inspection-items/{project_inspection_item_id}",
    ),
    (
        "POST",
        "/projects/{project_id}/inspection-items/"
        "{project_inspection_item_id}:deactivate",
    ),
    (
        "POST",
        "/projects/{project_id}/inspection-items/"
        "{project_inspection_item_id}:activate",
    ),
]


def _router_users(api_dir: Path) -> set[str]:
    """Modules that import the shared ``router`` from the common module."""
    users: set[str] = set()
    for path in sorted(api_dir.glob("*.py")):
        if path.stem in {COMMON, FACADE}:
            continue
        tree = ast.parse(path.read_text())
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.ImportFrom)
                and node.module == f"app.api.v1.{COMMON}"
                and any(alias.name == "router" for alias in node.names)
            ):
                users.add(path.stem)
    return users


def _facade_imports(facade: Path) -> set[str]:
    """Sibling modules the facade imports (``from app.api.v1 import x``)."""
    imported: set[str] = set()
    for node in ast.walk(ast.parse(facade.read_text())):
        if isinstance(node, ast.ImportFrom) and node.module == "app.api.v1":
            imported.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            prefix = "app.api.v1."
            if node.module.startswith(prefix):
                imported.add(node.module[len(prefix) :])
        elif isinstance(node, ast.Import):
            prefix = "app.api.v1."
            imported.update(
                alias.name[len(prefix) :]
                for alias in node.names
                if alias.name.startswith(prefix)
            )
    return imported


def unmounted_modules(api_dir: Path) -> list[str]:
    """Router-using modules that the facade never imports."""
    mounted = _facade_imports(api_dir / f"{FACADE}.py")
    return sorted(_router_users(api_dir) - mounted)


def route_order_diff(actual, expected) -> list[str]:
    """Human-readable differences between two ordered route lists."""
    if list(actual) == list(expected):
        return []
    diff = [f"count {len(actual)} != {len(expected)}"]
    for index, (a, e) in enumerate(zip(actual, expected, strict=False)):
        if a != e:
            diff.append(f"#{index}: got {a}, expected {e}")
    return diff


def _routes_of_router() -> list[tuple[str, str]]:
    from app.api.v1.inspection_planning import router

    return [
        (method, getattr(route, "path", ""))
        for route in router.routes
        for method in sorted(getattr(route, "methods", None) or [])
    ]


def test_every_router_user_is_mounted_by_the_facade():
    users = _router_users(API_DIR)
    assert users, "no module uses the shared planning router?"
    missing = unmounted_modules(API_DIR)
    assert missing == [], (
        f"not imported by {FACADE}.py (routes never mounted): {missing}"
    )


def test_unmounted_module_is_detected(tmp_path):
    """Negative control: a module left out of the facade must fail."""
    for source in API_DIR.glob("*.py"):
        (tmp_path / source.name).write_text(source.read_text())
    assert unmounted_modules(tmp_path) == []

    (tmp_path / "forgotten_routes.py").write_text(
        "from app.api.v1.inspection_planning_common import router\n"
    )
    assert unmounted_modules(tmp_path) == ["forgotten_routes"]

    facade = tmp_path / f"{FACADE}.py"
    facade.write_text(
        facade.read_text().replace(
            "from app.api.v1 import project_zones  # noqa: F401\n", ""
        )
    )
    assert unmounted_modules(tmp_path) == ["forgotten_routes", "project_zones"]


def test_route_order_is_pinned():
    actual = _routes_of_router()
    assert route_order_diff(actual, EXPECTED_ROUTES) == []


def test_route_order_diff_detects_a_swap():
    """Negative control: swapping two routes must be reported."""
    swapped = list(EXPECTED_ROUTES)
    swapped[2], swapped[6] = swapped[6], swapped[2]
    assert route_order_diff(swapped, EXPECTED_ROUTES)


def test_order_sensitive_paths_keep_their_relative_order():
    """Paths that overlap by pattern must keep their registration order."""
    actual = _routes_of_router()
    # Param-then-action paths: the bare ``{id}`` route is registered
    # before ``{id}:action`` and the static field list before its detail.
    assert actual.index(("GET", "/field/inspection-tasks")) < actual.index(
        ("GET", "/field/inspection-tasks/{task_id}")
    )
    assert actual.index(("GET", "/inspection-plans/{plan_id}")) < actual.index(
        ("POST", "/inspection-plans/{plan_id}:archive")
    )
    assert actual.index(("DELETE", "/inspection-tasks/{task_id}")) < (
        actual.index(("POST", "/inspection-tasks/{task_id}:cancel"))
    )


def _modules_to_import() -> list[str]:
    names = _router_users(API_DIR) | {COMMON, FACADE}
    return [f"app.api.v1.{name}" for name in sorted(names)]


@pytest.mark.parametrize("module", _modules_to_import())
def test_each_module_imports_in_a_fresh_process(module):
    """Importing any single module first must not hit a circular import."""
    result = subprocess.run(
        [sys.executable, "-c", f"import {module}"],
        cwd=BACKEND,
        env={"PYTHONPATH": str(BACKEND), "PATH": ""},
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 0, result.stderr[-2000:]
