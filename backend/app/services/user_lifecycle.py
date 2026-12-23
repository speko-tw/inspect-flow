"""帳號停用、重新啟用與永久退場（DOM-R67、DOM-R93）。"""

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import MetaData, Table, func, inspect, select
from sqlalchemy.orm import Session

from app.mail.tokens import revoke_tokens
from app.models import (
    AuditLog,
    AuthSession,
    InspectionTask,
    LoginCounter,
    LoginFailure,
    Project,
    ProjectMember,
    User,
    UserPassword,
)
from app.project_roles import ROLE_NAMES
from app.services.account_status import effectively_active_user_clause
from app.services.audit import record_audit_event
from app.services.operator import get_current_operator
from app.services.permissions import (
    active_project_manager_ids,
    calculate_effective_access,
)
from app.services.report_state import _lock_project
from app.services.users import (
    UserNoLongerExistsError,
    lock_user_for_mutation,
)


class InvalidRestoreSelectionError(ValueError):
    """DOM-R67：重新啟用只接受預覽內的項目。"""

    def __init__(self, details: list[str]) -> None:
        self.details = details
        super().__init__("Restore selection is outside the preview")


class UserDeletionError(ValueError):
    """人員尚不可刪除，或名稱確認不符。"""

    def __init__(
        self,
        message: str,
        *,
        field: str | None = None,
        reason: str,
    ) -> None:
        self.field = field
        self.reason = reason
        super().__init__(message)


def _user_reference_count(session: Session, user_id: uuid.UUID) -> int:
    """掃描 live schema 全部指向人員的 FK，排除可清除認證資料。"""
    connection = session.connection()
    inspector = inspect(connection)
    ignored = {
        "auth_sessions",
        "user_passwords",
        "login_counters",
        "login_failures",
    }
    count = 0
    metadata = MetaData()
    tables: dict[str, Table] = {}
    for table_name in inspector.get_table_names():
        if table_name in ignored:
            continue
        for foreign_key in inspector.get_foreign_keys(table_name):
            if foreign_key.get(
                "referred_table"
            ) != "users" or "id" not in foreign_key.get(
                "referred_columns", []
            ):
                continue
            table = tables.get(table_name)
            if table is None:
                table = Table(
                    table_name,
                    metadata,
                    autoload_with=connection,
                    resolve_fks=False,
                )
                tables[table_name] = table
            source_name = foreign_key["constrained_columns"][
                foreign_key["referred_columns"].index("id")
            ]
            count += (
                session.scalar(
                    select(func.count())
                    .select_from(table)
                    .where(table.c[source_name] == user_id)
                )
                or 0
            )
    if "inspection_tasks" in inspector.get_table_names():
        tasks = Table(
            "inspection_tasks",
            metadata,
            autoload_with=connection,
            resolve_fks=False,
        )
        if "actual_inspector_user_id" in tasks.c:
            count += (
                session.scalar(
                    select(func.count())
                    .select_from(tasks)
                    .where(tasks.c.actual_inspector_user_id == user_id)
                )
                or 0
            )
    count += (
        session.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.entity_type == "user",
                AuditLog.entity_id == user_id,
            )
        )
        or 0
    )
    return int(count)


def user_delete_impact(session: Session, user: User) -> dict:
    """回傳待交接的唯一 PM 專案數，包含目前所有 Project 狀態。"""
    project_ids = list(
        session.scalars(
            select(ProjectMember.project_id)
            .where(ProjectMember.user_id == user.id)
            .distinct()
        )
    )
    unique_ids = []
    for project_id in project_ids:
        managers = set(
            session.scalars(
                select(ProjectMember.user_id)
                .join(User, User.id == ProjectMember.user_id)
                .where(
                    ProjectMember.project_id == project_id,
                    ProjectMember.role == "manager",
                    User.deleted_at.is_(None),
                )
            )
        )
        if managers == {user.id}:
            unique_ids.append(project_id)
    tasks = (
        session.scalar(
            select(func.count(InspectionTask.id)).where(
                InspectionTask.assignee_id == user.id,
                InspectionTask.status.in_(("PENDING", "IN_PROGRESS")),
            )
        )
        or 0
    )
    return {
        "referenced_project_count": len(project_ids),
        "incomplete_assignment_count": int(tasks),
        "sole_project_manager": bool(unique_ids),
    }


def _lock_user_projects_for_deletion(
    session: Session, user_id: uuid.UUID
) -> None:
    """依穩定順序鎖定專案，序列化會改變唯一 PM 的人員刪除。"""
    project_ids = session.scalars(
        select(ProjectMember.project_id)
        .where(ProjectMember.user_id == user_id)
        .distinct()
        .order_by(ProjectMember.project_id)
    )
    for project_id in project_ids:
        _lock_project(session, project_id)


def delete_user(
    session: Session,
    user: User,
    *,
    confirmed_name: str,
) -> bool:
    """依 DOM-R10／R93 永久退場或移除從未被引用的帳號。"""
    user = lock_user_for_mutation(session, user)
    operator = get_current_operator(session)
    if operator.id == user.id:
        raise UserDeletionError(
            "An operator cannot delete their own account",
            reason="cannot_delete_self",
        )
    if user.deleted_at is not None:
        raise UserDeletionError(
            "User is already deleted", reason="already_deleted"
        )
    if user.is_active:
        raise UserDeletionError(
            "User must be disabled first",
            field="is_active",
            reason="must_disable_first",
        )
    if confirmed_name != user.username:
        raise UserDeletionError(
            "Confirmation username does not match",
            field="confirmation_name",
            reason="confirmation_username_mismatch",
        )
    if user.is_system:
        raise UserDeletionError(
            "Built-in account cannot be deleted", reason="built_in_account"
        )
    if user.is_active and user.is_admin:
        other_admins = (
            session.scalar(
                select(func.count(User.id)).where(
                    User.id != user.id,
                    User.is_active.is_(True),
                    User.is_admin.is_(True),
                    User.deleted_at.is_(None),
                )
            )
            or 0
        )
        if other_admins == 0:
            raise UserDeletionError(
                "Last active administrator cannot be deleted",
                reason="last_active_admin",
            )
    _lock_user_projects_for_deletion(session, user.id)
    impact = user_delete_impact(session, user)
    if impact["sole_project_manager"]:
        raise UserDeletionError(
            "Transfer project manager before deletion",
            reason="sole_project_manager",
        )

    reference_count = _user_reference_count(session, user.id)
    user.has_ever_been_referenced |= reference_count > 0
    physical = not user.has_ever_been_referenced
    user_id = user.id
    original_name = user.name_zh or user.username
    if not physical:
        started_tasks = session.scalars(
            select(InspectionTask).where(
                InspectionTask.started_by == user_id,
                InspectionTask.started_by_snapshot.is_(None),
            )
        )
        for task in started_tasks:
            task.started_by_snapshot = {
                "name_zh": original_name,
                "source": "pre_deletion_last_known_name",
            }
        completed_tasks = session.scalars(
            select(InspectionTask).where(
                InspectionTask.completed_by == user_id,
                InspectionTask.completed_by_snapshot.is_(None),
            )
        )
        for task in completed_tasks:
            task.completed_by_snapshot = {
                "name_zh": original_name,
                "name_source": "pre_deletion_last_known_name",
            }
    now = datetime.now(UTC)
    cleared_fields = [
        "email",
        "email_verified_at",
        "pending_email",
        "name_zh",
        "name_en",
        "company_id",
        "department",
        "location",
        "employee_no",
        "extension_1",
        "extension_2",
        "mobile",
        "line_id",
        "wechat_id",
        "responsibilities",
        "external_source",
        "external_id",
        "external_synced_at",
    ]
    before = {
        "username": user.username,
        "name_zh": original_name,
        "branch": "physical" if physical else "retired",
        "company_id": user.company_id,
        "deleted_at": now.isoformat(),
        "cleared_fields": cleared_fields,
    }
    # 退場後所有尚未使用的郵件連結一併作廢（AUT-R57）。
    revoke_tokens(session, user.id)
    session.query(AuthSession).filter(AuthSession.user_id == user.id).delete(
        synchronize_session=False
    )
    session.query(UserPassword).filter(UserPassword.user_id == user.id).delete(
        synchronize_session=False
    )
    session.query(LoginCounter).filter(LoginCounter.user_id == user.id).delete(
        synchronize_session=False
    )
    session.query(LoginFailure).filter(LoginFailure.user_id == user.id).delete(
        synchronize_session=False
    )
    # 退場後信箱已清除，尚未使用的郵件連結（含邀請）全數作廢。寄送紀錄
    # 以外鍵計入引用，所以寄過信的帳號走保留歷史列，不會撞到 RESTRICT。
    revoke_tokens(session, user.id)
    from app.services.audit import record_audit_event

    record_audit_event(
        session,
        "user.deleted",
        entity_id=user_id,
        before=before,
        after=None,
    )
    if physical:
        session.delete(user)
    else:
        user.username = f"deleted-{user.id.hex[:24]}"
        user.is_active = False
        user.is_admin = False
        user.deleted_at = now
        user.email = None
        user.email_verified_at = None
        user.pending_email = None
        user.name_zh = "已刪除人員"
        user.name_en = None
        user.company_id = None
        user.department = None
        user.location = None
        user.employee_no = None
        user.extension_1 = None
        user.extension_2 = None
        user.mobile = None
        user.line_id = None
        user.wechat_id = None
        user.responsibilities = None
        user.auth_source = "local"
        user.external_source = None
        user.external_id = None
        user.external_synced_at = None
        user.can_manage_people = False
        user.can_manage_all_projects = False
        user.can_manage_templates = False
        user.updated_by = operator.id
    session.flush()
    return physical


def deactivation_check(session: Session, user: User) -> list[Project]:
    """列出停用後將沒有啟用中專案經理的專案（DOM-R67、ADM-R33）。

    只供停用前提醒，不阻擋停用。「唯一的經理」以固定角色與帳號啟用
    狀態計算：停用的是該專案唯一啟用中的專案經理才列出。
    """
    if not user.is_active:
        return []
    access = calculate_effective_access(session, user_id=user.id)
    candidate_ids = [
        project_id
        for project_id, role in access.project_roles.items()
        if role == "manager"
    ]
    unique_manager_ids = [
        project_id
        for project_id in candidate_ids
        if active_project_manager_ids(session, project_id=project_id)
        == frozenset({user.id})
    ]
    if not unique_manager_ids:
        return []
    return list(
        session.scalars(
            select(Project)
            .where(Project.id.in_(unique_manager_ids))
            .order_by(Project.name, Project.id)
        )
    )


def unmanaged_project_ids(session: Session) -> frozenset[uuid.UUID]:
    """DOM-R67：找出沒有啟用中專案經理的專案。

    供 Admin 的「無人管理的專案」清單（ADM-R36），讓 Admin 或跨專案
    管理者替專案指定經理。
    """
    # 以 outer join 加上 count == 0 找缺口，因此完全沒有成員的專案
    # 也會列入。
    effective_managers = (
        select(
            ProjectMember.id.label("member_id"),
            ProjectMember.project_id.label("project_id"),
        )
        .join(User, User.id == ProjectMember.user_id)
        .where(
            ProjectMember.role == "manager",
            effectively_active_user_clause(),
            User.deleted_at.is_(None),
        )
        .subquery()
    )
    return frozenset(
        session.scalars(
            select(Project.id)
            .outerjoin(
                effective_managers,
                effective_managers.c.project_id == Project.id,
            )
            .group_by(Project.id)
            .having(func.count(effective_managers.c.member_id) == 0)
        ).all()
    )


def _restored_role(
    session: Session, user: User, project_id: uuid.UUID, role: str | None
) -> str | None:
    """重新啟用後在該專案的角色（負責人裁定 2026-12-19，#1071）。

    原本是經理、而專案目前已有「其他」啟用中經理時，以工程師回去，
    避免同一專案出現兩位經理；沒有其他經理則仍是經理。預覽與
    ``demote_restored_manager`` 用同一個查詢（``active_project_manager_ids``）
    判斷，條件必須一致。
    """
    if role != "manager":
        return role
    others = active_project_manager_ids(session, project_id=project_id) - {
        user.id
    }
    return "engineer" if others else role


def reactivation_preview(
    session: Session, user: User, *, summary_only: bool = False
) -> dict[str, Any]:
    """回傳停用帳號中可供 Admin 勾選恢復的目前資料（DOM-R67）。

    ``summary_only`` 只回數量與角色分佈、不含專案與任務名稱，給只能
    「全部還原／全部不還原」的人員管理者使用（裁定 9）；對在任一專案
    擔任經理的人，人員管理者只能全部還原（見 :func:`reactivate_user`）。

    唯讀，不改任何資料。停用期間成員身分保留（只是不生效），所以直接
    讀目前的資料列即可；沒有舊模組權限或委派可恢復（ADM-R33）。
    """
    memberships = session.execute(
        select(ProjectMember, Project)
        .join(Project, Project.id == ProjectMember.project_id)
        .where(ProjectMember.user_id == user.id)
        .order_by(Project.name, Project.id)
    ).all()
    # 只列建議指派仍指向此人、已派出且未完成的任務；停用期間已被
    # 改派的任務不還原也不列入（DOM-R67）。
    tasks = list(
        session.scalars(
            select(InspectionTask)
            .where(
                InspectionTask.assignee_id == user.id,
                InspectionTask.dispatched_at.is_not(None),
                InspectionTask.status.in_(("PENDING", "IN_PROGRESS")),
            )
            .order_by(InspectionTask.id)
        )
    )
    restored_roles = {
        project.id: _restored_role(session, user, project.id, member.role)
        for member, project in memberships
    }
    if summary_only:
        role_counts: dict[str, int] = {}
        for member, _project in memberships:
            key = member.role or ""
            role_counts[key] = role_counts.get(key, 0) + 1
        return {
            "user_id": user.id,
            "username": user.username,
            "management_rights": {
                "people": user.can_manage_people,
                "all_projects": user.can_manage_all_projects,
                "templates": user.can_manage_templates,
            },
            "is_admin": user.is_admin,
            "manager_project_count": role_counts.get("manager", 0),
            # 其中回去後改為工程師的專案數（已有其他經理）；只給數量，
            # 不洩漏專案名稱。
            "manager_demoted_count": sum(
                1
                for member, project in memberships
                if member.role == "manager"
                and restored_roles[project.id] != "manager"
            ),
            "project_count": len(memberships),
            "role_summary": [
                {
                    "role_id": key or None,
                    "role_name": ROLE_NAMES.get(key) if key else None,
                    "count": count,
                }
                for key, count in sorted(role_counts.items())
            ],
            "task_count": len(tasks),
        }
    return {
        "user_id": user.id,
        "username": user.username,
        # 將恢復的管理權（裁定 9）：確認前讓操作者看到這個人回來後
        # 能做什麼；持有任一管理權者只有 Admin 能啟用。
        "management_rights": {
            "people": user.can_manage_people,
            "all_projects": user.can_manage_all_projects,
            "templates": user.can_manage_templates,
        },
        "is_admin": user.is_admin,
        # 將恢復的專案角色，其中擔任經理的專案數另列。
        "manager_project_count": sum(
            1 for member, _project in memberships if member.role == "manager"
        ),
        "project_memberships": [
            {
                "project_id": project.id,
                "project_code": project.project_code,
                "project_name": project.name,
                "role_id": member.role,
                "role_name": ROLE_NAMES.get(member.role)
                if member.role
                else None,
                # 回去後的角色：原為經理但專案已有其他經理時是工程師。
                "restored_role_id": restored_roles[project.id],
                "restored_role_name": ROLE_NAMES.get(
                    restored_roles[project.id] or ""
                ),
            }
            for member, project in memberships
        ],
        "tasks": [
            {
                "task_id": task.id,
                "project_id": task.project_id,
                "name": task.name,
                "status": task.status,
            }
            for task in tasks
        ],
    }


def reactivate_user(
    session: Session,
    *,
    user_id: uuid.UUID,
    project_ids: list[uuid.UUID],
    task_ids: list[uuid.UUID],
    restore_all: bool = False,
) -> User:
    """依勾選結果原子恢復帳號項目並稽核（DOM-R67，裁定 9）。

    ``restore_all`` 為真時，在鎖定目標後以重算的預覽展開成全部專案與
    任務，不使用呼叫端先前算出的清單，避免預覽到送出之間資料變動而
    漏還原或還原過期項目；此時不得同時帶 ``project_ids``／``task_ids``。

    只恢復勾選的項目；沒勾的成員身分被移除、任務的建議指派被清空，
    各自依原事件寫稽核，最後寫一筆 ``user.active_changed`` 記下恢復與
    移除的內容。勾選值必須落在 :func:`reactivation_preview` 的範圍內，
    否則丟 :class:`InvalidRestoreSelectionError`。
    """
    actor = get_current_operator(session)
    # Service 層自己檢查，不只依賴路由層：Admin 或人員管理者可以，
    # 但被啟用者是 Admin 或持有任一管理權時只有 Admin 可以（裁定 9）。
    if not actor.is_admin and not actor.can_manage_people:
        raise PermissionError("Only Admin or people management may reactivate")
    user = session.get(User, user_id)
    if user is None:
        raise LookupError("User does not exist")
    try:
        user = lock_user_for_mutation(session, user)
    except UserNoLongerExistsError as exc:
        raise LookupError("User does not exist") from exc
    if not actor.is_admin and (
        user.is_admin
        or user.can_manage_people
        or user.can_manage_all_projects
        or user.can_manage_templates
    ):
        raise PermissionError("Only Admin may reactivate a person with rights")
    if user.deleted_at is not None:
        raise InvalidRestoreSelectionError(["已刪除人員不可重新啟用。"])
    if user.is_active:
        # 已啟用視為重複請求，不再恢復也不重複寫稽核。
        return user

    # 以鎖定後重算的預覽為準：預覽到送出之間資料可能已變動，
    # 勾選值只准落在這一份範圍內（DOM-R67）。
    preview = reactivation_preview(session, user)
    available_projects = {
        item["project_id"] for item in preview["project_memberships"]
    }
    available_tasks = {item["task_id"] for item in preview["tasks"]}
    if restore_all:
        if project_ids or task_ids:
            raise InvalidRestoreSelectionError(
                ["restore_all 不得與 project_ids、task_ids 同時使用"]
            )
        project_ids = list(available_projects)
        task_ids = list(available_tasks)
    elif not actor.is_admin and preview["manager_project_count"] > 0:
        # 人員管理者看不到逐項內容；不還原等於把這個人移出經理職位，
        # 而移出經理只有 Admin 能做（裁定 2、9），所以只能全部還原。
        raise InvalidRestoreSelectionError(
            ["此人是專案經理，移出經理須由系統管理員處理"]
        )
    errors = _selection_errors(
        project_ids, task_ids, available_projects, available_tasks
    )
    if errors:
        raise InvalidRestoreSelectionError(sorted(set(errors)))

    # project_members 與本模組互相呼叫，函式內才匯入。
    from app.services.project_members import (
        demote_restored_manager,
        lock_project,
        remove_project_member,
    )

    selected_projects = set(project_ids)
    removed_projects = available_projects - selected_projects
    # 要還原的專案裡，原本是經理的也要在專案鎖內重判是否已有其他經理
    # （預覽的角色可能已過期），所以一併鎖。
    manager_project_ids = {
        item["project_id"]
        for item in preview["project_memberships"]
        if item["role_id"] == "manager"
        and item["project_id"] in selected_projects
    }
    # 鎖順序與其他成員異動一致：先依 id 排序鎖專案列，再鎖成員列；
    # 先鎖成員列再鎖專案會與單筆移出、經理轉移互相等待而死結。
    for project_id in sorted(removed_projects | manager_project_ids):
        lock_project(session, project_id)
    for project_id in sorted(removed_projects):
        member = session.scalar(
            select(ProjectMember)
            .where(
                ProjectMember.project_id == project_id,
                ProjectMember.user_id == user.id,
            )
            .with_for_update()
        )
        if member is not None:
            # 走到這裡移出經理的只有 Admin（人員管理者對經理目標只能
            # 全部還原，上面已擋）；Admin 在預覽看過清單才勾選，視同
            # 已確認交接，所以不再套一般移出的經理保護與原因（DOM-R67）。
            remove_project_member(session, member, protect_manager=False)
    # 負責人裁定 2026-12-19（#1071）：專案已有其他啟用中經理時，原經理
    # 以工程師回去；沒有則仍是經理。
    demoted_projects: set[uuid.UUID] = set()
    for project_id in sorted(manager_project_ids):
        member = session.scalar(
            select(ProjectMember)
            .where(
                ProjectMember.project_id == project_id,
                ProjectMember.user_id == user.id,
            )
            .with_for_update()
        )
        if member is not None and demote_restored_manager(session, member):
            demoted_projects.add(project_id)

    selected_tasks = set(task_ids)
    cleared_tasks = available_tasks - selected_tasks
    # 鎖列後重驗建議指派仍是此人才清空，避免覆蓋預覽之後被改派的
    # 任務（DOM-R67：已被改派的不還原）。
    for task_id in sorted(cleared_tasks, key=str):
        task = session.scalar(
            select(InspectionTask)
            .where(InspectionTask.id == task_id)
            .with_for_update()
        )
        if task is not None and task.assignee_id == user.id:
            task.assignee_id = None
            task.updated_by = actor.id

    # 不經 set_is_active：它拒絕直接啟用（DOM-R67 要求帶恢復選項），
    # 也會另寫一筆事件；這裡改寫一筆含恢復內容的 user.active_changed。
    user.is_active = True
    user.updated_by = actor.id
    session.flush()
    record_audit_event(
        session,
        "user.active_changed",
        entity_id=user.id,
        before={"is_active": False},
        after={
            "is_active": True,
            "restored_project_ids": selected_projects,
            "removed_project_ids": removed_projects,
            "demoted_project_ids": demoted_projects,
            "cleared_task_ids": cleared_tasks,
        },
    )
    return user


def _selection_errors(
    project_ids: list[uuid.UUID],
    task_ids: list[uuid.UUID],
    available_projects: set[uuid.UUID],
    available_tasks: set[uuid.UUID],
) -> list[str]:
    values = (
        ("project_ids", project_ids, available_projects),
        ("task_ids", task_ids, available_tasks),
    )
    errors: list[str] = []
    # DOM-R67：重新啟用只接受預覽內的項目；重複值與預覽外的值都回報，
    # 由呼叫端彙整成一次 422。
    for name, selected, available in values:
        if len(selected) != len(set(selected)):
            errors.append(f"{name} contains duplicate values")
        errors.extend(
            f"{name}: {value} is not in the preview"
            for value in set(selected) - available
        )
    return errors


__all__ = [
    "InvalidRestoreSelectionError",
    "deactivation_check",
    "reactivation_preview",
    "reactivate_user",
    "unmanaged_project_ids",
]
