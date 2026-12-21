"""``scripts/generate-release-metadata.py`` 與 release.json 結構檢查。

以前一版 tag（v0.7.0）對目前的 HEAD 試算一次，確認腳本能在本 repo
執行、輸出符合 ``release/release.schema.json``，且與實際 migration
與 metadata 一致（issue #1032）。
"""

import importlib.util
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from types import ModuleType

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/generate-release-metadata.py"
SCHEMA = ROOT / "release/release.schema.json"
# 以此 tag 對 HEAD 試算：它已發布、不會再變。
BASELINE_TAG = "v0.7.0"


def load_script() -> ModuleType:
    spec = importlib.util.spec_from_file_location("release_metadata", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    # 不在 scripts/ 留下 __pycache__（未被 git 忽略）。
    previous = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    try:
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = previous
    return module


def _git_has(ref: str) -> bool:
    return (
        subprocess.run(
            ["git", "rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}"],
            cwd=ROOT,
            capture_output=True,
            check=False,
        ).returncode
        == 0
    )


def _require_environment() -> None:
    """CI 缺 tag 或 docker 要失敗；本機缺少時略過。"""
    problems = []
    if not _git_has(BASELINE_TAG):
        problems.append(f"git tag {BASELINE_TAG} is missing")
    if shutil.which("docker") is None:
        problems.append("docker CLI is missing")
    if problems and os.environ.get("CI"):
        pytest.fail("; ".join(problems))
    if problems:
        pytest.skip("; ".join(problems))


@pytest.fixture(scope="module")
def metadata() -> dict:
    _require_environment()
    result = subprocess.run(
        [
            sys.executable,
            str(SCRIPT),
            "--previous-tag",
            BASELINE_TAG,
            "--image-digest",
            "sha256:" + "0" * 64,
            "--require-digest",
        ],
        cwd=ROOT,
        capture_output=True,
        check=False,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def test_generated_metadata_matches_the_schema(metadata: dict) -> None:
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    load_script().validate(metadata, schema)


def test_metadata_matches_the_repository(metadata: dict) -> None:
    version = (ROOT / "VERSION").read_text(encoding="utf-8").strip()
    head = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=ROOT,
        capture_output=True,
        check=True,
        text=True,
    ).stdout.strip()
    assert metadata["version"] == version
    assert metadata["commit"] == head
    assert metadata["previous"]["tag"] == BASELINE_TAG
    assert metadata["image"]["tag"] == version
    assert {e["event_type"] for e in metadata["audit_events"]} >= {
        "project_member.roles_changed",
        "project.manager_transferred",
    }


def test_alembic_head_matches_the_scripts_in_the_repo(metadata: dict) -> None:
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    config = Config(str(ROOT / "backend/alembic.ini"))
    config.set_main_option("script_location", str(ROOT / "backend/alembic"))
    heads = ScriptDirectory.from_config(config).get_heads()
    assert heads == [metadata["alembic"]["head"]]
    migrated = (
        metadata["alembic"]["head"] != metadata["alembic"]["previous_head"]
    )
    assert metadata["alembic"]["has_migration"] is migrated


def test_new_tables_match_the_current_models(metadata: dict) -> None:
    import app.models  # noqa: F401  註冊所有資料表
    from app.db.base import Base

    new = {table["name"] for table in metadata["tables"]["new"]}
    assert new <= set(Base.metadata.tables)
    for table in metadata["tables"]["new"]:
        # 固定筆數與「等於升級前某表」二擇一（PDP-R16）。
        assert ("expected_rows" in table) != ("expected_rows_from" in table)
        if "expected_rows" in table:
            assert table["expected_rows"] >= 0


def test_schema_rejects_a_broken_document(metadata: dict) -> None:
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    module = load_script()
    broken = {**metadata, "commit": "not-a-sha"}
    with pytest.raises(module.ReleaseMetadataError):
        module.validate(broken, schema)
    missing = {k: v for k, v in metadata.items() if k != "alembic"}
    with pytest.raises(module.ReleaseMetadataError):
        module.validate(missing, schema)
    extra = {**metadata, "unexpected": 1}
    with pytest.raises(module.ReleaseMetadataError):
        module.validate(extra, schema)


def test_compose_diff_reports_hardening_changes() -> None:
    module = load_script()
    before = {
        "app": {
            "image": "img:TAG",
            "environment": {"A": "1"},
            "volumes": [{"type": "volume", "source": "d", "target": "/d"}],
        }
    }
    after = {
        "app": {
            "image": "img:TAG",
            "read_only": True,
            "tmpfs": ["/tmp:rw"],
            "cap_drop": ["ALL"],
            "security_opt": ["no-new-privileges:true"],
            "environment": {"A": "2", "B": "3"},
            "volumes": [
                {"type": "volume", "source": "d", "target": "/d"},
                {
                    "type": "bind",
                    "source": "/abs/config",
                    "target": "/config",
                    "read_only": True,
                },
            ],
        },
        "extra": {"image": "img:TAG"},
    }

    diff = module.compare_compose(before, after)

    assert diff["has_changes"] is True
    assert diff["services_added"] == ["extra"]
    changed = diff["services_changed"]["app"]
    assert changed["read_only"] == {"before": False, "after": True}
    assert changed["environment_names"] == {"added": ["B"], "removed": []}
    assert changed["cap_drop"]["added"] == ["ALL"]
    # bind 來源是機器路徑，不得進入輸出。
    assert changed["mounts"]["added"] == [
        {"type": "bind", "target": "/config", "read_only": True}
    ]
    assert "A" not in json.dumps(changed["environment_names"])


def test_table_overrides_apply_and_reject_stale_entries() -> None:
    module = load_script()
    overrides = {
        "new_table_rows": {"t_new": {"expected_rows": 3, "reason": "seed"}},
        "may_change_rows": [{"table": "t_old", "reason": "backfill"}],
    }

    tables = module.compare_tables(
        ["t_old"], ["t_old", "t_new", "t_plain"], overrides, []
    )

    assert tables["new"] == [
        {"name": "t_new", "expected_rows": 3, "reason": "seed"},
        {"name": "t_plain", "expected_rows": 0, "reason": ""},
    ]
    assert tables["may_change_rows"] == overrides["may_change_rows"]
    with pytest.raises(module.ReleaseMetadataError):
        module.compare_tables(
            ["t_old"], ["t_old"], {"new_table_rows": {"gone": {}}}, []
        )


def test_new_table_rows_can_derive_from_an_existing_table() -> None:
    module = load_script()
    overrides = {
        "new_table_rows": {
            "t_derived": {
                "expected_rows_from": "t_old",
                "reason": "backfilled from t_old",
            }
        }
    }

    tables = module.compare_tables(
        ["t_old"], ["t_old", "t_derived", "t_plain"], overrides, []
    )

    assert tables["new"] == [
        {
            "name": "t_derived",
            "expected_rows_from": "t_old",
            "reason": "backfilled from t_old",
        },
        {"name": "t_plain", "expected_rows": 0, "reason": ""},
    ]


def test_expected_rows_from_rejects_conflicts_and_unknown_sources() -> None:
    module = load_script()
    both = {
        "t_new": {
            "expected_rows": 1,
            "expected_rows_from": "t_old",
            "reason": "x",
        }
    }
    with pytest.raises(module.ReleaseMetadataError, match="only one"):
        module.compare_tables(
            ["t_old"], ["t_old", "t_new"], {"new_table_rows": both}, []
        )
    # 來源若是本版才新增的表，部署端升級前查不到筆數。
    unknown = {"t_new": {"expected_rows_from": "t_other", "reason": "x"}}
    with pytest.raises(module.ReleaseMetadataError, match="previous"):
        module.compare_tables(
            ["t_old"],
            ["t_old", "t_new", "t_other"],
            {"new_table_rows": unknown},
            [],
        )


def test_schema_requires_exactly_one_row_expectation() -> None:
    module = load_script()
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    table_schema = schema["properties"]["tables"]["properties"]["new"]["items"]
    fixed = {"name": "t", "expected_rows": 0, "reason": ""}
    derived = {"name": "t", "expected_rows_from": "t_old", "reason": ""}
    module.validate(fixed, table_schema)
    module.validate(derived, table_schema)
    for broken in (
        {"name": "t", "reason": ""},
        {**fixed, "expected_rows_from": "t_old"},
        {**derived, "expected_rows_from": "Bad Name"},
        {**derived, "expected_rows_from": 3},
    ):
        with pytest.raises(module.ReleaseMetadataError):
            module.validate(broken, table_schema)


def test_migration_row_declarations_merge_and_allow_overrides() -> None:
    module = load_script()
    declarations = [
        {"table": "roles", "reason": "second"},
        {"table": "roles", "reason": "first"},
        {"table": "audit_logs", "reason": "inserted"},
    ]

    tables = module.compare_tables(
        ["roles", "audit_logs"],
        ["roles", "audit_logs"],
        {"may_change_rows": [{"table": "roles", "reason": "override"}]},
        declarations,
    )

    assert tables["may_change_rows"] == [
        {"table": "audit_logs", "reason": "inserted"},
        {"table": "roles", "reason": "override"},
    ]


@pytest.mark.parametrize(
    "operation",
    [
        'op.execute("PRAGMA foreign_keys=OFF")',
        "op.bulk_insert(table, rows)",
        'sa.text("UPDATE companies SET work_scope = :value")',
        'sa.text("INSERT INTO roles (id) VALUES (:id)")',
        'sa.text("DELETE FROM roles WHERE id = :id")',
        "sa.update(table)",
        "table.insert()",
        "table.delete()",
    ],
)
def test_new_migration_row_operations_require_declarations(
    tmp_path: Path, operation: str
) -> None:
    module = load_script()
    path = tmp_path / "migration.py"
    path.write_text(
        f"from alembic import op\ndef upgrade():\n    {operation}\n",
        encoding="utf-8",
    )

    with pytest.raises(module.ReleaseMetadataError, match="MAY_CHANGE_ROWS"):
        module.migration_row_changes(path)


def test_row_neutral_migration_operation_requires_explicit_empty_declaration(
    tmp_path: Path,
) -> None:
    module = load_script()
    path = tmp_path / "migration.py"
    path.write_text(
        "MAY_CHANGE_ROWS: list[dict[str, str]] = []\n"
        'op.execute("PRAGMA foreign_keys=OFF")\n',
        encoding="utf-8",
    )

    assert module.migration_row_changes(path) == []


def test_release_range_rejects_unmarked_migration_after_policy_baseline(
    tmp_path: Path,
) -> None:
    module = load_script()
    versions = tmp_path / "backend/alembic/versions"
    versions.mkdir(parents=True)
    baseline = module.ROW_CHANGE_DECLARATION_BASELINE
    (versions / "baseline.py").write_text(
        f'revision = "{baseline}"\ndown_revision = None\n',
        encoding="utf-8",
    )
    migration = versions / "new.py"
    migration.write_text(
        f'revision = "new_revision"\ndown_revision = "{baseline}"\n'
        'op.execute("PRAGMA foreign_keys=OFF")\n',
        encoding="utf-8",
    )

    with pytest.raises(module.ReleaseMetadataError, match="MAY_CHANGE_ROWS"):
        module.collect_migration_row_changes(tmp_path, {"new_revision"})

    migration.write_text(
        f'revision = "new_revision"\ndown_revision = "{baseline}"\n'
        "MAY_CHANGE_ROWS = []\n"
        'op.execute("PRAGMA foreign_keys=OFF")\n',
        encoding="utf-8",
    )
    assert (
        module.collect_migration_row_changes(tmp_path, {"new_revision"}) == []
    )


@pytest.mark.parametrize(
    ("verb", "name"),
    [
        pytest.param(
            verb,
            name,
            id=f"{verb.lower()}-{name.replace(' ', '').replace('.', '-')}",
        )
        for verb in ("DELETE", "UPDATE", "INSERT INTO")
        for name in (
            "roles",
            '"roles"',
            "`roles`",
            "[roles]",
            "public.roles",
            '"public"."roles"',
            "`public`.`roles`",
            "[public].[roles]",
        )
    ],
)
def test_release_range_rejects_unmarked_quoted_sql_identifiers(
    tmp_path: Path, verb: str, name: str
) -> None:
    module = load_script()
    versions = tmp_path / "backend/alembic/versions"
    versions.mkdir(parents=True)
    baseline = module.ROW_CHANGE_DECLARATION_BASELINE
    if verb == "DELETE":
        sql = f"DELETE FROM {name} WHERE id = 1"
    elif verb == "UPDATE":
        sql = f"UPDATE {name} SET name = 'new' WHERE id = 1"
    else:
        sql = f"INSERT INTO {name} (id) VALUES (1)"
    statement = f"connection.execute(sa.text({sql!r}))"
    (versions / "baseline.py").write_text(
        f'revision = "{baseline}"\ndown_revision = None\n',
        encoding="utf-8",
    )
    (versions / "new.py").write_text(
        f'revision = "new_revision"\ndown_revision = "{baseline}"\n'
        "import sqlalchemy as sa\n"
        "def upgrade():\n"
        f"    {statement}\n",
        encoding="utf-8",
    )

    with pytest.raises(module.ReleaseMetadataError, match="MAY_CHANGE_ROWS"):
        module.collect_migration_row_changes(tmp_path, {"new_revision"})


@pytest.mark.parametrize(
    ("imports", "operation"),
    [
        ("", "connection.execute(table.delete())"),
        (
            "import sqlalchemy as sa\n",
            'connection.execute(sa.text("DELETE FROM roles WHERE id = :id"))',
        ),
        (
            "from sqlalchemy import update\n",
            'connection.execute(update(table).values(name="new"))',
        ),
        (
            "from sqlalchemy import insert\n",
            "connection.execute(insert(table).values(id=1))",
        ),
        (
            "from sqlalchemy import delete as remove_rows\n",
            "connection.execute(remove_rows(table))",
        ),
        (
            "",
            "    from sqlalchemy import delete as remove_rows\n"
            "    connection.execute(remove_rows(table))",
        ),
    ],
)
def test_release_range_rejects_unmarked_direct_import_dml(
    tmp_path: Path, imports: str, operation: str
) -> None:
    module = load_script()
    versions = tmp_path / "backend/alembic/versions"
    versions.mkdir(parents=True)
    baseline = module.ROW_CHANGE_DECLARATION_BASELINE
    (versions / "baseline.py").write_text(
        f'revision = "{baseline}"\ndown_revision = None\n',
        encoding="utf-8",
    )
    indented_operation = operation
    if not operation.startswith("    "):
        indented_operation = f"    {operation}"
    (versions / "new.py").write_text(
        f'revision = "new_revision"\ndown_revision = "{baseline}"\n'
        f"{imports}"
        "def upgrade():\n"
        f"{indented_operation}\n",
        encoding="utf-8",
    )

    with pytest.raises(module.ReleaseMetadataError, match="MAY_CHANGE_ROWS"):
        module.collect_migration_row_changes(tmp_path, {"new_revision"})


@pytest.mark.parametrize("verb", ["DELETE", "UPDATE", "INSERT INTO"])
@pytest.mark.parametrize("use_fstring", [False, True])
def test_release_range_detects_escaped_sql(
    tmp_path: Path, verb: str, use_fstring: bool
) -> None:
    module = load_script()
    versions = tmp_path / "backend/alembic/versions"
    versions.mkdir(parents=True)
    baseline = module.ROW_CHANGE_DECLARATION_BASELINE
    table_name = '"roles"'
    sql = (
        f"{verb} FROM {table_name} WHERE id = 1"
        if verb == "DELETE"
        else f"{verb} {table_name} SET name = 'new' WHERE id = 1"
        if verb == "UPDATE"
        else f"{verb} {table_name} (id) VALUES (1)"
    )
    escaped_sql = sql.replace('"', '\\"')
    literal = f'f"{escaped_sql} {{1}}"' if use_fstring else f'"{escaped_sql}"'
    (versions / "baseline.py").write_text(
        f'revision = "{baseline}"\ndown_revision = None\n', encoding="utf-8"
    )
    (versions / "new.py").write_text(
        f'revision = "new_revision"\ndown_revision = "{baseline}"\n'
        "import sqlalchemy as sa\ndef upgrade():\n"
        f"    connection.execute(sa.text({literal}))\n",
        encoding="utf-8",
    )
    with pytest.raises(module.ReleaseMetadataError, match="MAY_CHANGE_ROWS"):
        module.collect_migration_row_changes(tmp_path, {"new_revision"})


@pytest.mark.parametrize("verb", ["DELETE FROM", "UPDATE", "INSERT INTO"])
@pytest.mark.parametrize("declared", [False, True])
def test_release_range_detects_interpolated_table_names(
    tmp_path: Path, verb: str, declared: bool
) -> None:
    module = load_script()
    versions = tmp_path / "backend/alembic/versions"
    versions.mkdir(parents=True)
    baseline = module.ROW_CHANGE_DECLARATION_BASELINE
    declaration = (
        'MAY_CHANGE_ROWS = [{"table": "roles", "reason": "test"}]\n'
        if declared
        else ""
    )
    sql = f'f"{verb} {{table}} WHERE id = 1"'
    source = (
        f'revision = "new_revision"\ndown_revision = "{baseline}"\n'
        f"{declaration}"
        "import sqlalchemy as sa\n"
        "def upgrade():\n"
        '    table = "roles"\n'
        f"    connection.execute(sa.text({sql}))\n"
    )
    (versions / "baseline.py").write_text(
        f'revision = "{baseline}"\ndown_revision = None\n', encoding="utf-8"
    )
    path = versions / "new.py"
    path.write_text(source, encoding="utf-8")
    if declared:
        assert module.collect_migration_row_changes(
            tmp_path, {"new_revision"}
        ) == [{"table": "roles", "reason": "test"}]
    else:
        with pytest.raises(
            module.ReleaseMetadataError,
            match=(
                r"new\.py:6: SQL table is unknown.*"
                r"manually declare MAY_CHANGE_ROWS"
            ),
        ):
            module.collect_migration_row_changes(tmp_path, {"new_revision"})


def test_historic_migrations_before_policy_baseline_are_grandfathered(
    tmp_path: Path,
) -> None:
    module = load_script()
    versions = tmp_path / "backend/alembic/versions"
    versions.mkdir(parents=True)
    (versions / "historic.py").write_text(
        'revision = "historic_revision"\ndown_revision = None\n'
        'op.execute("PRAGMA foreign_keys=OFF")\n',
        encoding="utf-8",
    )

    assert (
        module.collect_migration_row_changes(tmp_path, {"historic_revision"})
        == []
    )


def test_current_repository_migrations_have_policy_declarations() -> None:
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    module = load_script()
    config = Config(str(ROOT / "backend/alembic.ini"))
    config.set_main_option("script_location", str(ROOT / "backend/alembic"))
    revisions = {
        revision.revision
        for revision in ScriptDirectory.from_config(config).walk_revisions()
    }

    changes = module.collect_migration_row_changes(ROOT, revisions)

    assert {item["table"] for item in changes} >= {
        "roles",
        "role_permissions",
        "audit_logs",
        "companies",
        "reports",
        "report_photo_references",
        "report_photo_blobs",
    }


def test_migration_row_declarations_must_be_literal_and_well_formed(
    tmp_path: Path,
) -> None:
    module = load_script()
    path = tmp_path / "migration.py"
    path.write_text(
        "MAY_CHANGE_ROWS = make_declaration()\n",
        encoding="utf-8",
    )

    with pytest.raises(module.ReleaseMetadataError, match="literal list"):
        module.migration_row_changes(path)

    path.write_text(
        'MAY_CHANGE_ROWS = [{"table": "roles"}]\n', encoding="utf-8"
    )
    with pytest.raises(module.ReleaseMetadataError, match="table and reason"):
        module.migration_row_changes(path)


def test_contract_files_are_read_from_the_exported_ref(
    tmp_path: Path,
) -> None:
    """契約與覆寫採匯出的 ref 內容，而非目前 checkout 的檔案。"""
    module = load_script()
    release = tmp_path / "release"
    release.mkdir()
    (release / "audit-events.json").write_text(
        json.dumps({"events": [{"event_type": "only.in_ref"}]}),
        encoding="utf-8",
    )
    (release / "overrides.json").write_text(
        json.dumps({"9.9.9": {"may_change_rows": [{"table": "t"}]}}),
        encoding="utf-8",
    )

    events, overrides, source = module.read_ref_contract(tmp_path, "9.9.9")

    assert events == [{"event_type": "only.in_ref"}]
    assert overrides == {"may_change_rows": [{"table": "t"}]}
    assert source == "ref"
    # 目前 checkout 的契約內容不同，不得混入。
    current = json.loads(
        (ROOT / "release/audit-events.json").read_text(encoding="utf-8")
    )
    assert events != current["events"]


def test_ref_without_contract_files_reports_absent(tmp_path: Path) -> None:
    module = load_script()

    events, overrides, source = module.read_ref_contract(tmp_path, "0.7.0")

    assert (events, overrides, source) == ([], {}, "absent")


def test_historic_ref_does_not_inherit_the_current_contract() -> None:
    """v0.7.0 沒有契約檔：不得套用目前 checkout 的契約。"""
    _require_environment()
    result = subprocess.run(
        [
            sys.executable,
            str(SCRIPT),
            "--previous-tag",
            "v0.6.3",
            "--current-ref",
            BASELINE_TAG,
        ],
        cwd=ROOT,
        capture_output=True,
        check=False,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    produced = json.loads(result.stdout)
    assert produced["audit_events"] == []
    assert produced["audit_events_source"] == "absent"
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    load_script().validate(produced, schema)
