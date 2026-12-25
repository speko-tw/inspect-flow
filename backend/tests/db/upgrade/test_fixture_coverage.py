"""夾具本身的涵蓋範圍（SHT-R14、R15、AC09）。

夾具若悄悄少了某張表、某個欄位或某種情境，之後的 migration 測試就會
「過得很漂亮卻什麼都沒保護」。這裡逐項鎖住夾具該有的內容。
"""

import pytest
from sqlalchemy import inspect, text

from tests.db.upgrade.harness import DatabaseFactory
from tests.db.upgrade.upgrade_audit import (
    REPORT_DOMAIN_TABLES,
    RESETTABLE_TABLES,
    TASK_DOMAIN_TABLES,
)
from tests.fixtures.upgrade.populated_v077 import (
    FIXTURE_REVISION,
    WHOLE_ZONE_NAME,
)

# 保留表中確實無法寫值的可空欄位（要寫理由）；其餘每個可空欄位都至少
# 有一列有值。
UNCOVERABLE_COLUMNS: dict[tuple[str, str], str] = {
    (
        "project_evidence_requirements",
        "max_count",
    ): "CHECK 限定為 NULL（不設上限）",
    (
        "template_evidence_requirements",
        "max_count",
    ): "CHECK 限定為 NULL（不設上限）",
}


def test_every_table_has_rows_and_no_orphans(
    database_factory: DatabaseFactory,
):
    target = database_factory.target("populated")
    snapshot, orphans = target.snapshot()
    assert snapshot.head == FIXTURE_REVISION
    empty = sorted(n for n, t in snapshot.tables.items() if not t.row_count)
    assert empty == [], f"夾具沒有涵蓋這些表：{empty}"
    assert orphans == []


def test_retained_tables_cover_every_nullable_column(
    database_factory: DatabaseFactory,
):
    """保留表每個可空欄位至少一列有值，否則 NULL 化的 bug 抓不到。"""
    target = database_factory.target("populated")
    snapshot, _ = target.snapshot()
    missing: list[str] = []
    with target.connection() as connection:
        inspector = inspect(connection)
        for table, data in snapshot.tables.items():
            if table in RESETTABLE_TABLES:
                continue
            for column in inspector.get_columns(table):
                name = column["name"]
                if not column["nullable"] or (table, name) in (
                    UNCOVERABLE_COLUMNS
                ):
                    continue
                if all(row[name] is None for row in data.rows.values()):
                    missing.append(f"{table}.{name}")
    assert missing == [], f"保留表的可空欄位從未寫值：{missing}"


def test_reset_domain_tables_cover_most_nullable_columns(
    database_factory: DatabaseFactory,
):
    """重置範圍內的表也盡量涵蓋，讓 M2 的清空前後比對有料可比。"""
    target = database_factory.target("populated")
    snapshot, _ = target.snapshot()
    missing: list[str] = []
    with target.connection() as connection:
        inspector = inspect(connection)
        for table in sorted(RESETTABLE_TABLES):
            for column in inspector.get_columns(table):
                name = column["name"]
                if column["nullable"] and all(
                    row[name] is None
                    for row in snapshot.tables[table].rows.values()
                ):
                    missing.append(f"{table}.{name}")
    # 允許少數互斥欄位（例如已核發與草稿專屬欄位在同一張表）從未同時
    # 出現，但不得整批漏掉。
    assert len(missing) <= 12, f"重置範圍內太多可空欄位從未寫值：{missing}"


def test_fixture_scenarios_for_zones_and_names(
    database_factory: DatabaseFactory,
):
    target = database_factory.target("populated")
    manifest = database_factory.manifest
    with target.connection() as connection:
        rows = connection.execute(
            text(
                "SELECT p.project_code, count(z.id) FROM projects p "
                "LEFT JOIN project_zones z ON z.project_id = p.id "
                "GROUP BY p.project_code"
            )
        ).all()
        whole = connection.execute(
            text(
                "SELECT count(DISTINCT project_id) FROM project_zones "
                "WHERE name = :n"
            ),
            {"n": WHOLE_ZONE_NAME},
        ).scalar_one()
        longest = connection.execute(
            text(
                "SELECT max(length(source_system_name)) "
                "FROM project_inspection_items"
            )
        ).scalar_one()
        long_template = connection.execute(
            text("SELECT max(length(name)) FROM template_systems")
        ).scalar_one()
    zone_counts = dict(rows)
    assert len(manifest.project_keys) == 5
    for key in manifest.zero_zone_projects:
        assert zone_counts[f"DEMO-{key.upper()}"] == 0
    assert whole == len(manifest.projects_with_whole_zone) == 2
    # 超過 64 字的系統名稱：PostgreSQL 會報錯、SQLite 靜默放行。
    assert longest > 64 and long_template > 64


def test_report_number_scenarios_exercise_the_merge(
    database_factory: DatabaseFactory,
):
    """RPT-AC52：編號高水位的併入不能是空轉。"""
    manifest = database_factory.manifest
    required = manifest.required_high_water()
    stored = manifest.sequence_high_water
    # 手改成 050 後已釋放的系列、沒有對應列的範圍、舊格式、跨專案同範圍。
    assert required[("p1", '["","rpt"]')] == 50
    assert required[("p1", '["hv","rpt"]')] == 50
    assert required[("p1", "")] == 7
    assert required[("p2", '["","rpt"]')] == 12
    assert stored[("p1", '["","rpt"]')] < 50
    assert ("p1", '["hv","rpt"]') not in stored
    assert stored[("p1", "")] < 7
    assert stored[("p2", '["","rpt"]')] < 12
    # scope 與程式一致：全小寫，不含大寫字母。
    assert all(scope == scope.lower() for _, scope in stored)
    below = [k for k, v in required.items() if stored.get(k, 0) < v]
    assert len(below) >= 4, below
    # 已釋放的 050 與手改編號都在資料庫裡。
    target = database_factory.target("populated")
    with target.connection() as connection:
        released = (
            connection.execute(
                text(
                    "SELECT document_number FROM report_series "
                    "WHERE released_at IS NOT NULL"
                )
            )
            .scalars()
            .all()
        )
    assert "DEMO-RPT-050" in released


@pytest.mark.parametrize("variant", ["reports_only", "tasks_only", "empty"])
def test_data_variants_have_the_intended_shape(
    database_factory: DatabaseFactory, variant: str
):
    target = database_factory.target(variant)
    snapshot, orphans = target.snapshot()
    assert orphans == []
    counts = {n: t.row_count for n, t in snapshot.tables.items()}
    task_rows = sum(counts[t] for t in TASK_DOMAIN_TABLES)
    report_rows = sum(counts[t] for t in REPORT_DOMAIN_TABLES)
    if variant == "reports_only":
        assert task_rows == 0
        assert counts["reports"] > 0 and counts["report_series"] > 0
    elif variant == "tasks_only":
        assert report_rows == 0
        assert counts["inspection_tasks"] > 0
    else:
        assert task_rows == report_rows == 0
        # 帳號、專案等保留表也是空的；只剩 migration 自帶的單例列。
        assert counts["users"] == counts["projects"] == 0
        assert counts["mail_notification_settings"] == 1
