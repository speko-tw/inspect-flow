"""TPL-R06：數值標準條件新增嚴格的 `>`、`<`（#1226）。

Revises: b1213d0a1e01
"""

from collections.abc import Sequence

from alembic import op

revision: str = "c1226a1b2c3d"
down_revision: str | Sequence[str] | None = "b1213d0a1e01"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# 只放寬或收緊 CHECK 條件，不新增、不修改、不刪除任何資料列。
MAY_CHANGE_ROWS: list[dict[str, str]] = []

# (資料表, 完整的 CHECK 名稱)；名稱沿用既有命名慣例，降版才找得到。
_TARGETS = (
    (
        "template_numeric_standards",
        "ck_template_numeric_standards_numeric_standard_condition_valid",
    ),
    (
        "project_numeric_standards",
        "ck_project_numeric_standards_project_numeric_condition_valid",
    ),
    (
        "task_snapshot_numeric_standards",
        "ck_task_snapshot_numeric_standards_"
        "task_snapshot_numeric_condition_valid",
    ),
)
_NEW_CONDITION = "condition IN ('<=', '>=', '<', '>', '=', 'range')"
_OLD_CONDITION = "condition IN ('<=', '>=', '=', 'range')"


def _replace_check(table: str, name: str, condition: str) -> None:
    # SQLite 不能直接改 CHECK，只能重建表；PostgreSQL 同一路徑也成立。
    with op.batch_alter_table(table) as batch:
        batch.drop_constraint(op.f(name), type_="check")
        batch.create_check_constraint(op.f(name), condition)


def upgrade() -> None:
    """放寬條件值域；既有資料列都落在新值域內，所以不需要回填。"""
    for table, name in _TARGETS:
        _replace_check(table, name, _NEW_CONDITION)


def downgrade() -> None:
    """還原舊值域；已有嚴格條件的資料會被拒絕，不靜默改寫判定意思。"""
    bind = op.get_bind()
    for table, _name in _TARGETS:
        found = bind.exec_driver_sql(
            f"SELECT COUNT(*) FROM {table} "  # noqa: S608 -- 常數表名
            "WHERE condition IN ('<', '>')"
        ).scalar_one()
        if found:
            raise RuntimeError(
                f"{table} 仍有 {found} 筆使用 > 或 < 的數值標準，"
                "降版前須先改寫或移除這些標準"
            )
    for table, name in _TARGETS:
        _replace_check(table, name, _OLD_CONDITION)
