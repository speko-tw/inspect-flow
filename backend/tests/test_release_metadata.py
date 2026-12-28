"""``scripts/generate-release-metadata.py`` 與 release.json 結構檢查。

以前一個穩定 tag（與發版流程相同，由 HEAD 的 VERSION 推得）對目前的
HEAD 試算一次，確認腳本能在本 repo 執行、輸出符合
``release/release.schema.json``，且與實際 migration 與 metadata 一致
（issue #1032）。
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
# 歷史 ref 測試用：它已發布、不會再變。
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
    # 省略 --previous-tag：與發版流程一樣取版號小於本版的最大穩定 tag。
    previous = load_script().previous_stable_tag(version)
    assert metadata["previous"]["tag"] == previous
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
    forms = ("expected_rows", "expected_rows_from", "expected_rows_check")
    for table in metadata["tables"]["new"]:
        # 三種形式恰好用一種（PDP-R16）。
        assert sum(form in table for form in forms) == 1
        if "expected_rows" in table:
            assert table["expected_rows"] >= 0
    # v0.7.5 的回填表在本範圍內時，要走「等於升級前公司數」的新路徑。
    reservations = [
        table
        for table in metadata["tables"]["new"]
        if table["name"] == "company_identifier_reservations"
    ]
    for table in reservations:
        assert table["expected_rows_from"] == "companies"
        assert table["reason"].strip()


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


def test_new_table_rows_can_be_checked_manually() -> None:
    module = load_script()
    overrides = {
        "new_table_rows": {
            "t_manual": {
                "expected_rows_check": "manual",
                "reason": "conditional backfill; see release notes",
            }
        }
    }

    tables = module.compare_tables(
        ["t_old"], ["t_old", "t_manual"], overrides, []
    )

    assert tables["new"] == [
        {
            "name": "t_manual",
            "expected_rows_check": "manual",
            "reason": "conditional backfill; see release notes",
        }
    ]


@pytest.mark.parametrize(
    ("entry", "match"),
    [
        (
            {
                "expected_rows": 1,
                "expected_rows_from": "t_old",
                "reason": "x",
            },
            "only one",
        ),
        (
            {"expected_rows_check": "manual", "expected_rows_from": "t_old"},
            "only one",
        ),
        ({"expected_rows_from": "t_other", "reason": "x"}, "previous"),
        ({"expected_rows_from": "t_old"}, "reason"),
        ({"expected_rows_from": "t_old", "reason": "  "}, "reason"),
        ({"expected_rows_check": "manual"}, "reason"),
        ({"expected_rows_check": "auto", "reason": "x"}, "manual"),
    ],
)
def test_expected_rows_forms_reject_invalid_overrides(
    entry: dict, match: str
) -> None:
    module = load_script()
    with pytest.raises(module.ReleaseMetadataError, match=match):
        module.compare_tables(
            ["t_old"],
            ["t_old", "t_new", "t_other"],
            {"new_table_rows": {"t_new": entry}},
            [],
        )


def test_written_new_table_must_declare_its_expected_rows() -> None:
    module = load_script()
    written = [{"table": "t_new", "reason": "backfilled"}]

    # migration 會寫入新表卻沒明寫預期筆數：不得退回預設 0。
    with pytest.raises(module.ReleaseMetadataError, match="t_new"):
        module.compare_tables(["t_old"], ["t_old", "t_new"], {}, written)
    with pytest.raises(module.ReleaseMetadataError, match="t_new"):
        module.compare_tables(
            ["t_old"],
            ["t_old", "t_new"],
            {"new_table_rows": {"t_new": {"reason": "only a reason"}}},
            written,
        )
    # 明寫固定 0 是有意識的宣告，允許。
    tables = module.compare_tables(
        ["t_old"],
        ["t_old", "t_new"],
        {"new_table_rows": {"t_new": {"expected_rows": 0, "reason": "r"}}},
        written,
    )
    assert tables["new"][0]["expected_rows"] == 0
    # 純新增空表（沒有資料異動宣告）維持預設 0。
    tables = module.compare_tables(["t_old"], ["t_old", "t_new"], {}, [])
    assert tables["new"][0]["expected_rows"] == 0


def test_schema_requires_exactly_one_row_expectation() -> None:
    module = load_script()
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    table_schema = schema["properties"]["tables"]["properties"]["new"]["items"]
    fixed = {"name": "t", "expected_rows": 0, "reason": ""}
    derived = {"name": "t", "expected_rows_from": "t_old", "reason": "r"}
    manual = {"name": "t", "expected_rows_check": "manual", "reason": "r"}
    for valid in (fixed, derived, manual):
        module.validate(valid, table_schema)
    for broken in (
        {"name": "t", "reason": ""},
        {**fixed, "expected_rows_from": "t_old"},
        {**fixed, "expected_rows_check": "manual"},
        {**derived, "expected_rows_check": "manual"},
        {**derived, "expected_rows_from": "Bad Name"},
        {**derived, "expected_rows_from": 3},
        {**derived, "reason": ""},
        {**derived, "reason": "  "},
        {**manual, "reason": ""},
        {**manual, "expected_rows_check": "auto"},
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


def test_template_audit_release_entities_match_runtime_registry() -> None:
    """released audit entities and runtime event names stay aligned."""
    import app.services.report_templates  # noqa: F401
    from app.services.audit import _EVENT_CATALOG

    events = json.loads(
        (ROOT / "release/audit-events.json").read_text(encoding="utf-8")
    )["events"]
    for event_type in (
        "report.template_updated",
        "report.template_version_removed",
    ):
        release = next(
            row for row in events if row["event_type"] == event_type
        )
        assert release["entity_type"] == _EVENT_CATALOG[event_type].entity_type


def test_m2_row_changes_match_every_reset_table_and_release_declaration() -> (
    None
):
    """M2 declares each destructive table and sequence high-water update."""
    module = load_script()
    path = ROOT / (
        "backend/alembic/versions/b0802d6f9a31_reset_inspection_domain.py"
    )
    declarations = module.migration_row_changes(path, require_declaration=True)
    expected = {
        "inspection_plans",
        "inspection_tasks",
        "task_inspection_items",
        "task_requirement_snapshots",
        "task_snapshot_points",
        "task_snapshot_text_standards",
        "task_snapshot_numeric_standards",
        "task_snapshot_measurement_fields",
        "task_snapshot_evidence_requirements",
        "inspection_results",
        "result_measurements",
        "result_follow_ups",
        "task_corrections",
        "evidence",
        "evidence_variants",
        "evidence_point_links",
        "reports",
        "report_series",
        "report_snapshots",
        "report_generation_attempts",
        "report_selections",
        "report_company_role_mappings",
        "report_photo_blobs",
        "report_photo_references",
        "report_sequences",
    }
    assert {row["table"] for row in declarations} == expected
    assert len(declarations) == len(expected)
    assert all(row["reason"].strip() for row in declarations)

    overrides = json.loads(
        (ROOT / "release/overrides.json").read_text(encoding="utf-8")
    )
    # 服務啟動時登記新版內建版面不是 migration 寫入，另列一筆宣告；
    # 其餘必須與 M2 的宣告逐項相同。
    startup = [
        row
        for row in overrides["0.8.0"]["may_change_rows"]
        if row["table"] == "report_template_versions"
    ]
    assert len(startup) == 1
    assert "內建版面" in startup[0]["reason"]
    assert [
        row
        for row in overrides["0.8.0"]["may_change_rows"]
        if row["table"] != "report_template_versions"
    ] == declarations


def test_row_changes_allow_known_removed_tables_and_reject_typos() -> None:
    module = load_script()
    removed_change = {"table": "dropped", "reason": "M2 reset"}
    result = module.compare_tables(
        ["kept", "dropped"], ["kept"], {}, [removed_change]
    )
    assert result["removed"] == ["dropped"]
    assert result["may_change_rows"] == [removed_change]
    with pytest.raises(module.ReleaseMetadataError, match="do not exist"):
        module.compare_tables(
            ["kept", "dropped"],
            ["kept"],
            {},
            [{"table": "misspelled", "reason": "M2 reset"}],
        )
    with pytest.raises(module.ReleaseMetadataError, match="do not exist"):
        module.compare_tables(
            ["kept", "dropped"],
            ["kept"],
            {
                "may_change_rows": [
                    {"table": "misspelled", "reason": "M2 reset"}
                ]
            },
            [],
        )


def test_m1_m2_row_changes_match_0_8_override_and_removed_tables() -> None:
    module = load_script()
    revisions = {"b0801c4a7e11", "b0802d6f9a31"}
    changes = module.collect_migration_row_changes(ROOT, revisions)
    assert len(changes) == 28

    overrides = json.loads(
        (ROOT / "release/overrides.json").read_text(encoding="utf-8")
    )["0.8.0"]
    current = module.table_names(ROOT)
    previous = sorted(
        (set(current) - {"support_gate"})
        | {row["table"] for row in changes}
    )
    tables = module.compare_tables(previous, current, overrides, changes)

    assert set(tables["removed"]) == {
        "inspection_plans",
        "result_follow_ups",
    }
    # M1／M2 的 28 張加上啟動時登記內建版面的 report_template_versions。
    assert len(tables["may_change_rows"]) == 29
    changed = {
        row["table"]: row["reason"] for row in tables["may_change_rows"]
    }
    assert "SHT-R101" in changed["project_zones"]
    assert "SHT-R12" in changed["inspection_plans"]
    assert "RPT-R43" in changed["report_sequences"]
    assert "RPT-AC32" in changed["report_template_versions"]


def test_report_m3_declares_no_data_changes() -> None:
    """M3 adds structure only; release metadata must see no row writes."""
    module = load_script()
    path = ROOT / (
        "backend/alembic/versions/c1172a1b2c3d_add_report_m3_fields.py"
    )
    assert module.migration_row_changes(path, require_declaration=True) == []
