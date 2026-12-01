"""DOM-R80：公司選填報告資料與 Logo；既有公司維持空值。"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "c873a1b2c3d4"
down_revision: str | Sequence[str] | None = "c878a1b2c3d4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """只新增可空欄位，不更改既有名稱、啟用狀態與人員連結。"""
    for name, size in (
        ("report_name", 256),
        ("report_name_en", 256),
        ("address", 512),
        ("phone", 64),
        ("fax", 64),
        ("email", 254),
        ("website", 512),
        ("logo_digest", 64),
        ("tax_id", 8),
    ):
        op.add_column("companies", sa.Column(name, sa.String(size)))
    op.add_column("companies", sa.Column("logo_key", sa.Uuid()))


def downgrade() -> None:
    """移除新增欄位；儲存檔由維運盤點，不在降版時破壞檔案。"""
    for name in (
        "tax_id",
        "logo_key",
        "logo_digest",
        "website",
        "email",
        "fax",
        "phone",
        "address",
        "report_name_en",
        "report_name",
    ):
        op.drop_column("companies", name)
