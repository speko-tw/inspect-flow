"""集中計算固定角色權限與專案存取範圍（DOM-R19、DOM-R26、DOM-R59、
DOM-R69）。

本模組只讀取呼叫時已 flush 的資料，不替呼叫端 flush，避免權限判斷
意外送出尚未完成的寫入。帳號狀態、三項全域管理權與專案固定角色在同一
組入口計算，讓 API、``/auth/me`` 與其他 Service 不必各自推導授權
（AUT-R51）。

授權模型（#1071）：

- 專案內容權限只來自該專案 ``ProjectMember`` 的唯一固定角色（逐層包含）；
- 三項全域管理權（人員管理、跨專案管理、範本管理）與專案角色獨立：持有
  者只有對應管理功能，不因此取得專案內容權限（DOM-R60、DOM-R92）；
- 同一人兼具管理權與專案角色時兩者各自生效、互不收回。
"""

import uuid
from dataclasses import dataclass, field

from sqlalchemy import Select, event, select
from sqlalchemy.orm import Session

from app.auth.dependencies import get_request_effective_access_cache
from app.models import ProjectMember, User
from app.project_roles import ProjectRole, role_at_least, role_permission_codes


def has_only_legacy_memberships(session: Session) -> bool:
    """#1237：整庫有成員卻全無固定角色；只供啟動提醒，不判斷授權。"""
    # 固定角色的讀取集中在既有邊界內，診斷也不替呼叫端 flush。
    with session.no_autoflush:
        if session.scalar(select(ProjectMember.id).limit(1)) is None:
            return False
        return (
            session.scalar(
                select(ProjectMember.id)
                .where(ProjectMember.role.is_not(None))
                .limit(1)
            )
            is None
        )


@dataclass(frozen=True)
class EffectiveAccess:
    """集中回傳一個人的有效權限與專案身分快照。

    ``project_roles`` 保留所有成員身分及其固定角色，因為部分端點只看
    是否為專案成員；``role`` 為空的舊資料（#1083 轉換前）不持有任何
    專案權限，但仍算成員。
    """

    is_active: bool
    is_admin: bool
    can_manage_people: bool = False
    can_manage_all_projects: bool = False
    can_manage_templates: bool = False
    project_permissions: frozenset[str] = frozenset()
    project_permissions_by_project: dict[uuid.UUID, frozenset[str]] = field(
        default_factory=dict
    )
    project_roles: dict[uuid.UUID, str | None] = field(default_factory=dict)
    project_role: str | None = None

    @property
    def project_memberships(self) -> frozenset[uuid.UUID]:
        """所有專案成員身分，包含尚無固定角色的舊資料。"""
        return frozenset(self.project_roles)

    @property
    def has_people_management(self) -> bool:
        """Admin 或人員管理權（AUT-R20）。"""
        return self.is_admin or self.can_manage_people

    @property
    def has_all_projects_management(self) -> bool:
        """Admin 或跨專案管理權。"""
        return self.is_admin or self.can_manage_all_projects

    @property
    def has_template_management(self) -> bool:
        """Admin 或範本管理權。"""
        return self.is_admin or self.can_manage_templates

    def has_role_at_least(self, project_id: uuid.UUID, minimum: str) -> bool:
        """在 ``project_id`` 的固定角色是否不低於 ``minimum``。

        不看 Admin；呼叫端自行決定 Admin 例外。
        """
        return role_at_least(self.project_roles.get(project_id), minimum)

    @property
    def is_member_of_any_project(self) -> bool:
        """是否至少加入一個專案（含尚未轉換、沒有固定角色的舊成員）。"""
        return bool(self.project_roles)


@event.listens_for(Session, "after_flush")
def _clear_request_access_cache_after_flush(
    session: Session, flush_context
) -> None:
    """Flush 後清除請求快取，避免授權讀到寫入前的資料。"""
    cache = get_request_effective_access_cache()
    if cache is not None:
        cache.clear()


@event.listens_for(Session, "after_rollback")
def _clear_request_access_cache_after_rollback(session: Session) -> None:
    """DOM-R69、#712：回滾後不可保留未提交交易中計算的權限。"""
    cache = get_request_effective_access_cache()
    if cache is not None:
        cache.clear()


def calculate_effective_access(
    session: Session,
    *,
    user_id: uuid.UUID,
    project_id: uuid.UUID | None = None,
) -> EffectiveAccess:
    """依 DOM-R59／DOM-R69 集中計算管理權、專案角色與權限代碼。

    將這些結果放在同一個快照，避免各入口用不同查詢推導授權，並保留
    尚無角色成員的專案身分供只要求成員資格的端點使用。
    """
    cache = get_request_effective_access_cache()
    # 請求內以 id(session) 隔離交易；flush／rollback 事件會清除快取。
    # 日後若以 Core bulk 寫入權限相關表，會繞過 ORM flush 事件，
    # 寫入端必須同步清除請求快取，避免沿用舊權限（DOM-R69）。
    cache_key = (id(session), user_id, project_id)
    if cache is not None and not (
        session.new or session.dirty or session.deleted
    ):
        cached = cache.get(cache_key)
        if cached is not None:
            return cached

    with session.no_autoflush:
        person = session.execute(
            select(
                User.is_active,
                User.is_admin,
                User.can_manage_people,
                User.can_manage_all_projects,
                User.can_manage_templates,
            ).where(User.id == user_id)
        ).one_or_none()
        if person is None:
            result = EffectiveAccess(is_active=False, is_admin=False)
            if cache is not None:
                cache[cache_key] = result
            return result
        roles = {
            member_project_id: role
            for member_project_id, role in session.execute(
                select(ProjectMember.project_id, ProjectMember.role).where(
                    ProjectMember.user_id == user_id
                )
            ).all()
        }
    by_project = {
        member_project_id: role_permission_codes(role)
        for member_project_id, role in roles.items()
    }
    result = EffectiveAccess(
        is_active=person.is_active,
        is_admin=person.is_admin,
        can_manage_people=person.can_manage_people,
        can_manage_all_projects=person.can_manage_all_projects,
        can_manage_templates=person.can_manage_templates,
        project_permissions=(
            by_project.get(project_id, frozenset())
            if project_id is not None
            else frozenset()
        ),
        project_permissions_by_project=by_project,
        project_roles=roles,
        project_role=roles.get(project_id) if project_id else None,
    )
    if cache is not None and not (
        session.new or session.dirty or session.deleted
    ):
        cache[cache_key] = result
    return result


def project_member_ids_with_permission(
    session: Session,
    *,
    project_id: uuid.UUID,
    permission_code: str,
    active_only: bool = False,
) -> frozenset[uuid.UUID]:
    """DOM-R69：回傳具指定動作權限且非 Admin 的專案成員。

    由固定角色矩陣判斷，端點不自行重算授權；IP-R12 呼叫端可要求只保留
    啟用帳號，讓候選清單和實際指派驗證使用相同條件。
    """
    with session.no_autoflush:
        rows = session.execute(
            select(
                ProjectMember.user_id,
                ProjectMember.role,
                User.is_active,
                User.is_admin,
            )
            .join(User, User.id == ProjectMember.user_id)
            .where(ProjectMember.project_id == project_id)
        ).all()
    return frozenset(
        user_id
        for user_id, role, is_active, is_admin in rows
        if (is_active or not active_only)
        and not is_admin
        and permission_code in role_permission_codes(role)
    )


def active_project_managers_statement() -> Select[
    uuid.UUID, uuid.UUID, str | None, str
]:
    """DOM-R67／DOM-R97：可履責經理的唯一查詢母體。

    只回傳名冊識別欄位；呼叫者仍須先驗證用途權限。管理台彙總和
    成員保護共用啟用、已完成邀請條件，避免畫面誤判已有經理。
    """
    return (
        select(
            ProjectMember.project_id,
            User.id.label("user_id"),
            User.name_zh,
            User.username,
        )
        .select_from(ProjectMember)
        .join(User, User.id == ProjectMember.user_id)
        .where(
            ProjectMember.role == ProjectRole.MANAGER.value,
            User.is_active.is_(True),
            User.account_activation == "ready",
        )
    )


def active_project_manager_ids(
    session: Session, *, project_id: uuid.UUID
) -> frozenset[uuid.UUID]:
    """DOM-R67：專案中啟用且已完成邀請的專案經理。"""
    managers = active_project_managers_statement().subquery()
    with session.no_autoflush:
        return frozenset(
            session.scalars(
                select(managers.c.user_id).where(
                    managers.c.project_id == project_id
                )
            ).all()
        )


def effective_permissions(
    session: Session, *, user_id: uuid.UUID, project_id: uuid.UUID
) -> frozenset[str]:
    """DOM-R26：``user_id`` 在 ``project_id`` 依固定角色持有的代碼集合。

    非成員與尚無角色的成員都回空集合。
    """
    return calculate_effective_access(
        session, user_id=user_id, project_id=project_id
    ).project_permissions
