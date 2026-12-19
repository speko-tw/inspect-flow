"""專案成員的固定角色指派、移出與專案經理保護（DOM-R19、DOM-R25、
DOM-R36、DOM-R64～R70，#1075）。

每位成員在每個專案恰有一個固定角色（``viewer``／``inspector``／
``engineer``／``manager``）。所有寫入都在呼叫端的交易內進行，每個成功
操作恰寫一筆 DOM-R22 稽核事件：

- :func:`add_project_member`：加入成員並指定角色，寫
  ``project_member.roles_changed``（``before.role`` 為空值）；
- :func:`set_project_member_role`：修改單一角色，同值不寫；
- :func:`remove_project_member`：移出成員，寫 ``project_member.removed``；
- :func:`transfer_project_manager`：同一交易把經理責任轉給另一位成員，
  只寫 ``project.manager_transferred``；
- :func:`assign_project_manager`：專案沒有啟用中經理時，由 Admin 或
  跨專案管理者指定（不能指定自己，DOM-R70）。

專案經理保護（DOM-R67、DOM-R70）：任何人（含 Admin）都不能用一般移出
或降級移除經理，責任換人必須用轉移；被拒絕的角色指派另以獨立交易
保存 ``project_member.assignment_denied``（ALG-R28）。專案列是同一專案
角色異動共用的鎖，序列化最後一位經理檢查。
"""

import logging
import uuid
from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.base import uuid7
from app.models import Project, ProjectMember, User
from app.project_roles import ROLE_KEYS, ProjectRole
from app.services import audit as audit_service
from app.services.audit import record_audit_event
from app.services.operator import get_current_operator

logger = logging.getLogger(__name__)

_MANAGER = ProjectRole.MANAGER.value
_SELF_ROLE_CHANGE_REASON = "self_role_change"
_MANAGER_PROTECTED_REASON = "manager_protected"
_SELF_ASSIGNMENT_REASON = "self_assignment"


class ProjectMemberError(ValueError):
    """專案成員操作被規則拒絕的共同父類別。"""


class InvalidProjectRoleError(ProjectMemberError):
    """角色不是四個固定角色之一（DOM-R19）。"""


class IneligibleMemberError(ProjectMemberError):
    """人員已停用或是系統帳號，不能加入專案。"""


class SelfRoleChangeError(ProjectMemberError):
    """不能修改自己在專案的角色（DOM-R70）。"""


class ManagerProtectedError(ProjectMemberError):
    """一般移出／降級不得移除專案經理，須用轉移（DOM-R67）。"""


class LastProjectManagerError(ProjectMemberError):
    """操作會讓專案沒有啟用中的專案經理（DOM-R67）。"""


class ManagerTransferInvalidError(ProjectMemberError):
    """經理轉移的來源或對象不合法。"""


class ManagerAlreadyAssignedError(ProjectMemberError):
    """專案已有啟用中的經理，不需代為指定。"""


class SelfManagerAssignmentError(ProjectMemberError):
    """代為指定經理時不得指定自己（DOM-R70）。"""


def check_role(role: object) -> str:
    """回傳合法的固定角色鍵，否則丟 :class:`InvalidProjectRoleError`。"""
    if not isinstance(role, str) or role not in ROLE_KEYS:
        raise InvalidProjectRoleError("Role must be a fixed project role")
    return role


def _lock_project(session: Session, project_id: uuid.UUID) -> None:
    """鎖專案列，序列化同一專案的角色異動與最後經理檢查。"""
    found = session.scalar(
        select(Project.id).where(Project.id == project_id).with_for_update()
    )
    if found is None:
        raise ProjectMemberError("Project does not exist")


def _active_manager_ids(
    session: Session, project_id: uuid.UUID
) -> frozenset[uuid.UUID]:
    from app.services.permissions import active_project_manager_ids

    return active_project_manager_ids(session, project_id=project_id)


def _record_roles_changed(
    session: Session,
    member: ProjectMember,
    *,
    before_role: str | None,
    after_role: str | None,
) -> None:
    record_audit_event(
        session,
        "project_member.roles_changed",
        entity_id=member.id,
        project_id=member.project_id,
        before={
            "role": before_role,
            "project_id": member.project_id,
            "user_id": member.user_id,
        },
        after={
            "role": after_role,
            "project_id": member.project_id,
            "user_id": member.user_id,
        },
    )


def _record_denied(
    session: Session,
    *,
    project_id: uuid.UUID,
    project_member_id: uuid.UUID,
    user_id: uuid.UUID,
    role: str | None,
    reason: str,
) -> None:
    """以獨立交易保留拒絕稽核，不受請求主交易回滾影響（ALG-R28）。

    稽核失敗只記錄 log 並吞掉，避免覆蓋原本要回傳的拒絕錯誤。
    """
    try:
        audit_service.record_audit_event_in_independent_transaction(
            session,
            "project_member.assignment_denied",
            entity_id=project_member_id,
            project_id=project_id,
            before=None,
            after={
                "project_id": project_id,
                "user_id": user_id,
                "role": role,
                "reason": reason,
            },
        )
    except Exception:
        logger.exception("Could not write independent role denial")


def _check_eligible(user: User | None) -> User:
    if user is None:
        raise ValueError("User does not exist")
    if not user.is_active or user.is_system or user.deleted_at is not None:
        raise IneligibleMemberError(
            "Inactive, deleted or system users cannot join projects"
        )
    return user


def add_project_member(
    session: Session,
    *,
    project_id: uuid.UUID,
    user_id: uuid.UUID,
    role: str,
) -> ProjectMember:
    """加入 ``user_id`` 並指定恰一個固定角色（DOM-R25、DOM-R19）。

    加入直接生效、不需對方接受；呼叫端須先確認操作者是專案經理或
    Admin。寫一筆 ``project_member.roles_changed``（``before.role`` 為
    空值）。
    """
    role = check_role(role)
    operator = get_current_operator(session)
    user = _check_eligible(session.get(User, user_id))
    member = ProjectMember(
        id=uuid7(),
        project_id=project_id,
        user_id=user.id,
        role=role,
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(member)
    session.flush()
    _record_roles_changed(session, member, before_role=None, after_role=role)
    return member


def set_project_member_role(
    session: Session,
    member: ProjectMember,
    role: str,
    *,
    actor_user_id: uuid.UUID | None = None,
) -> ProjectMember:
    """以單一固定角色取代成員的角色（DOM-R19、DOM-R70）。

    同值不寫稽核也不改時間戳。非 Admin 不能改自己的角色；任何人都不能
    以降級移除經理，責任換人須用 :func:`transfer_project_manager`。
    """
    role = check_role(role)
    operator = get_current_operator(session)
    actor_id = actor_user_id or operator.id
    _lock_project(session, member.project_id)
    session.refresh(member)
    before_role = member.role
    if before_role == role:
        return member
    user = session.get(User, member.user_id)
    if user is None:
        raise ValueError(f"User {member.user_id} does not exist")
    actor = session.get(User, actor_id)
    if actor is not None and not actor.is_admin and actor.id == user.id:
        _record_denied(
            session,
            project_id=member.project_id,
            project_member_id=member.id,
            user_id=user.id,
            role=role,
            reason=_SELF_ROLE_CHANGE_REASON,
        )
        raise SelfRoleChangeError("Users cannot change their own role")
    if before_role == _MANAGER:
        _record_denied(
            session,
            project_id=member.project_id,
            project_member_id=member.id,
            user_id=user.id,
            role=role,
            reason=_MANAGER_PROTECTED_REASON,
        )
        raise ManagerProtectedError(
            "A manager cannot be demoted; use manager transfer"
        )
    if user.is_active is False and role != before_role:
        raise IneligibleMemberError("Inactive users cannot change roles")
    member.role = role
    member.updated_by = operator.id
    session.flush()
    _record_roles_changed(
        session, member, before_role=before_role, after_role=role
    )
    return member


def set_project_member_roles_batch(
    session: Session,
    members: Sequence[tuple[ProjectMember, str]],
    *,
    actor_user_id: uuid.UUID | None = None,
) -> None:
    """依序套用多筆單一角色變更；任何一筆被拒絕整批由呼叫端回滾。"""
    for member, role in members:
        set_project_member_role(
            session, member, role, actor_user_id=actor_user_id
        )


def list_project_members(
    session: Session, project_id: uuid.UUID
) -> list[ProjectMember]:
    """Return ``project_id``'s members, oldest join first.

    Read-only query for the member management page. Ties on
    ``created_at`` fall back to the UUID so the order is stable.
    """
    return list(
        session.scalars(
            select(ProjectMember)
            .where(ProjectMember.project_id == project_id)
            .order_by(ProjectMember.created_at, ProjectMember.id)
        )
    )


def remove_project_member(
    session: Session,
    member: ProjectMember,
    *,
    actor_user_id: uuid.UUID | None = None,
    protect_manager: bool = True,
) -> None:
    """把人移出專案（DOM-R36）：刪除 ``ProjectMember`` 列並寫一筆
    ``project_member.removed``。

    一般移出不得移除專案經理（DOM-R67、DOM-R70）；
    ``protect_manager=False`` 只給人員刪除與帳號重新啟用這類已先確認
    過交接的內部流程使用。
    """
    operator = get_current_operator(session)
    actor_id = actor_user_id or operator.id
    _lock_project(session, member.project_id)
    session.refresh(member)
    if protect_manager and member.role == _MANAGER:
        _record_denied(
            session,
            project_id=member.project_id,
            project_member_id=member.id,
            user_id=member.user_id,
            role=None,
            reason=_MANAGER_PROTECTED_REASON,
        )
        raise ManagerProtectedError(
            "A manager cannot be removed; use manager transfer"
        )
    actor = session.get(User, actor_id)
    if (
        protect_manager
        and actor is not None
        and not actor.is_admin
        and actor.id == member.user_id
    ):
        _record_denied(
            session,
            project_id=member.project_id,
            project_member_id=member.id,
            user_id=member.user_id,
            role=None,
            reason=_SELF_ROLE_CHANGE_REASON,
        )
        raise SelfRoleChangeError("Users cannot remove themselves")
    before = {
        "project_id": member.project_id,
        "user_id": member.user_id,
        "role": member.role,
    }
    member_id = member.id
    project_id = member.project_id
    session.delete(member)
    session.flush()
    record_audit_event(
        session,
        "project_member.removed",
        entity_id=member_id,
        project_id=project_id,
        before=before,
        after=None,
    )


def transfer_project_manager(
    session: Session,
    *,
    project_id: uuid.UUID,
    from_user_id: uuid.UUID,
    to_user_id: uuid.UUID,
    previous_manager_role: str = ProjectRole.ENGINEER.value,
) -> tuple[ProjectMember, ProjectMember]:
    """同一交易把專案經理責任由現任經理轉給另一位現有成員（DOM-R67）。

    現任經理改為 ``previous_manager_role``（預設專案工程師，且必須低於
    經理）；失敗時兩筆角色都不變。對象必須是啟用中的現有成員，且目前
    不是經理。只寫一筆 ``project.manager_transferred``，不另寫一般角色
    變更事件。
    """
    previous_manager_role = check_role(previous_manager_role)
    if previous_manager_role == _MANAGER or from_user_id == to_user_id:
        raise ManagerTransferInvalidError("Transfer source and target differ")
    operator = get_current_operator(session)
    _lock_project(session, project_id)
    rows = {
        member.user_id: member
        for member in session.scalars(
            select(ProjectMember).where(
                ProjectMember.project_id == project_id,
                ProjectMember.user_id.in_((from_user_id, to_user_id)),
            )
        )
    }
    source = rows.get(from_user_id)
    target = rows.get(to_user_id)
    if source is None or target is None or source.role != _MANAGER:
        raise ManagerTransferInvalidError(
            "Source must be a current manager and target a member"
        )
    target_user = session.get(User, to_user_id)
    if (
        target.role == _MANAGER
        or target_user is None
        or not target_user.is_active
        or target_user.deleted_at is not None
    ):
        raise ManagerTransferInvalidError(
            "Target must be an active non-manager member"
        )
    target_before_role = target.role
    source.role = previous_manager_role
    target.role = _MANAGER
    source.updated_by = operator.id
    target.updated_by = operator.id
    session.flush()
    record_audit_event(
        session,
        "project.manager_transferred",
        entity_id=project_id,
        project_id=project_id,
        before={
            "from_user_id": from_user_id,
            "to_user_id": to_user_id,
            "from_role": _MANAGER,
            "to_role": target_before_role,
        },
        after={
            "from_user_id": from_user_id,
            "to_user_id": to_user_id,
            "from_role": previous_manager_role,
            "to_role": _MANAGER,
        },
    )
    return source, target


def assign_project_manager(
    session: Session,
    *,
    project_id: uuid.UUID,
    user_id: uuid.UUID,
    actor_user_id: uuid.UUID | None = None,
) -> ProjectMember:
    """專案沒有啟用中經理時代為指定經理（DOM-R70）。

    對象可以是現有成員（升為經理）或非成員（加入並設為經理）；不能指定
    操作者自己。已有啟用中經理時拒絕，換人須用轉移。
    """
    operator = get_current_operator(session)
    actor_id = actor_user_id or operator.id
    _lock_project(session, project_id)
    if user_id == actor_id:
        _record_denied(
            session,
            project_id=project_id,
            project_member_id=uuid7(),
            user_id=user_id,
            role=_MANAGER,
            reason=_SELF_ASSIGNMENT_REASON,
        )
        raise SelfManagerAssignmentError(
            "Operators cannot assign themselves as manager"
        )
    if _active_manager_ids(session, project_id):
        raise ManagerAlreadyAssignedError("Project already has a manager")
    user = _check_eligible(session.get(User, user_id))
    member = session.scalar(
        select(ProjectMember).where(
            ProjectMember.project_id == project_id,
            ProjectMember.user_id == user.id,
        )
    )
    if member is None:
        return add_project_member(
            session, project_id=project_id, user_id=user.id, role=_MANAGER
        )
    before_role = member.role
    member.role = _MANAGER
    member.updated_by = operator.id
    session.flush()
    _record_roles_changed(
        session, member, before_role=before_role, after_role=_MANAGER
    )
    return member


__all__ = [
    "IneligibleMemberError",
    "InvalidProjectRoleError",
    "LastProjectManagerError",
    "ManagerAlreadyAssignedError",
    "ManagerProtectedError",
    "ManagerTransferInvalidError",
    "ProjectMemberError",
    "SelfManagerAssignmentError",
    "SelfRoleChangeError",
    "add_project_member",
    "assign_project_manager",
    "check_role",
    "list_project_members",
    "remove_project_member",
    "set_project_member_role",
    "set_project_member_roles_batch",
    "transfer_project_manager",
]
