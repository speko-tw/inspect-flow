"""合併預設角色修補與報告照片資產兩條 migration 分支。"""

from collections.abc import Sequence

revision: str = "f3d4a6b8c1e2"
down_revision: str | Sequence[str] | None = (
    "a64b82e1f309",
    "c204d5e6f7a8",
)
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """只收斂已各自完成的兩條分支，不重跑其資料或結構變更。"""


def downgrade() -> None:
    """移除分支收斂點；各分支的回退仍由 Alembic 個別執行。"""
