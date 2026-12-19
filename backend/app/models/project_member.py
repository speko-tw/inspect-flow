"""``ProjectMember`` model (DOM-R15, DOM-R19, DOM-R25) plus the legacy
role-assignment table ``ProjectMemberRole``.

``ProjectMember`` shares the common structure DOM-R15 lists for it
(UUID primary key, ``created_at``/``updated_at``/``created_by``/
``updated_by`` via ``TimestampedBase``/``AuditMixin``, same as
``Company``): a ``Project``/``User`` pair, unique per DOM-R25.

P3（#1075）起每位成員在每個專案恰有一個固定角色，存在 ``role`` 欄
（``viewer``／``inspector``／``engineer``／``manager``，DOM-R19）。
``role`` 在資料庫允許為空，只因 #1083 的轉換程式要先讀舊角色資料再填
入對應的固定角色；為空的成員不持有任何專案權限（沒有權限聯集可
推導）。應用程式的寫入路徑一律帶角色，#1083 完成轉換後再收緊為
``NOT NULL``。

``ProjectMemberRole`` 是舊制多角色指派表，P3 起不參與授權，也沒有
ORM 關聯；資料表保留，只供 #1083 轉換程式讀取後移除。
"""

import uuid

from sqlalchemy import CheckConstraint, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, validates
from sqlalchemy.types import Uuid

from app.db.base import TimestampedBase
from app.models._audit import AuditMixin
from app.project_roles import ROLE_KEYS


class ProjectMember(AuditMixin, TimestampedBase):
    """One ``User``'s participation in one ``Project`` (DOM-R25) with
    exactly one fixed project role (DOM-R19). ``project_id``/``user_id``
    are both required and unique as a pair.
    """

    __tablename__ = "project_members"

    project_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("projects.id"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id"), nullable=False
    )
    # DOM-R19：固定四角色之一；空值只存在於 #1083 轉換前的舊資料。
    role: Mapped[str | None] = mapped_column(String(16), nullable=True)

    __table_args__ = (
        # DOM-R25: one membership row per (project, user) pair.
        UniqueConstraint("project_id", "user_id"),
        CheckConstraint(
            "role IS NULL OR role IN "
            "('viewer', 'inspector', 'engineer', 'manager')",
            name="role",
        ),
    )

    @validates("role")
    def _validate_role(self, key: str, value: str | None) -> str | None:
        if value is not None and value not in ROLE_KEYS:
            raise ValueError(
                f"ProjectMember.role must be one of {sorted(ROLE_KEYS)}"
            )
        return value


class ProjectMemberRole(TimestampedBase):
    """One ``Role`` assigned to one ``ProjectMember`` (DOM-R25's
    "得指派多個 Role，同一個 Role 在同一筆成員上不得重複指派"). See
    this module's docstring for why this table gets
    ``TimestampedBase`` but not ``AuditMixin``, unlike
    ``ProjectMember`` itself.
    """

    __tablename__ = "project_member_roles"

    project_member_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("project_members.id", ondelete="CASCADE"),
        nullable=False,
    )
    role_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("roles.id", ondelete="CASCADE"),
        nullable=False,
    )

    __table_args__ = (
        # DOM-R25: no duplicate role assignment on the same member.
        UniqueConstraint("project_member_id", "role_id"),
    )
