"""專案的寫入與查詢入口（DOM-R14、DOM-R40-R44、DOM-R76）。"""

import uuid
from collections.abc import Sequence
from datetime import date
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.company_roles import DEFAULT_COMPANY_ROLE, is_company_role_registered
from app.models import Project
from app.project_roles import ProjectRole
from app.services import UNSET, _Unset
from app.services.audit import record_audit_event
from app.services.operator import get_current_operator
from app.services.project_member_counts import (
    count_active_project_members as _count_active_project_members,
)
from app.services.project_members import (
    IneligibleMemberError,
    MemberUserNotFoundError,
    add_project_member,
)

# DOM-R76：改本公司角色的原因，去除前後空白後 1～256 字元。
COMPANY_ROLE_REASON_MAX_LENGTH = 256


class InvalidProjectFieldError(ValueError):
    """送進來的專案欄位沒通過 model 驗證。"""


class ProjectUnchangedError(ValueError):
    """更新請求沒有帶任何專案欄位。"""


class InvalidCompanyRoleError(InvalidProjectFieldError):
    """DOM-R76：``company_role`` 不是登記表裡的值。

    獨立成子類別，是為了讓 API 能把錯誤指到 ``/company_role`` 欄位
    （ADM-R28 要求錯誤顯示在欄位旁），而不是只回整體驗證失敗。
    """


class CompanyRoleReasonTooLongError(InvalidProjectFieldError):
    """DOM-R76：改角色的原因去除前後空白後超過上限。

    與「缺原因」分開：過長是欄位格式問題，API 指到
    ``/company_role_change_reason``，缺原因則用專用錯誤碼。
    """


class InvalidProjectManagerError(ValueError):
    """DOM-R65：開專案指定的專案經理不存在、已停用或是系統帳號。"""


class CompanyRoleReasonRequiredError(ValueError):
    """DOM-R76：改了 ``company_role`` 卻沒給可用的原因。

    API 對應專用錯誤碼 ``project.company_role_reason_required``，
    前端靠它把提示放在原因欄旁。
    """


def create_project(
    session: Session,
    *,
    project_code: str,
    name: str,
    client_name: str,
    site_location: str,
    manager_user_id: uuid.UUID,
    company_role: str | None = DEFAULT_COMPANY_ROLE,
    planned_start_date: date | None = None,
    planned_completion_date: date | None = None,
) -> Project:
    """建立專案並依 DOM-R65 在同一交易指定一位專案經理。

    ``manager_user_id`` 必填，可以是操作者自己（#1071）；專案、經理的
    ``ProjectMember`` 與 ``project.created`` 稽核同一交易寫入，要嘛一起
    成功、要嘛一起回滾。呼叫端須先確認操作者是 Admin 或跨專案管理者。
    ``company_role`` 省略時為承攬施工方（DOM-R76）；帶 ``None`` 或
    未登記的值會被拒絕，未登記時丟 ``InvalidCompanyRoleError``。
    """
    _require_registered_role(company_role)
    fields: dict[str, object] = {
        "project_code": project_code,
        "name": name,
        "client_name": client_name,
        "site_location": site_location,
        "company_role": company_role,
    }
    operator = get_current_operator(session)
    try:
        project = Project(
            **fields,
            planned_start_date=planned_start_date,
            planned_completion_date=planned_completion_date,
            created_by=operator.id,
            updated_by=operator.id,
        )
    except ValueError as exc:
        raise InvalidProjectFieldError from exc
    session.add(project)
    session.flush()
    record_audit_event(
        session,
        "project.created",
        entity_id=project.id,
        before=None,
        after={
            "project_code": project.project_code,
            "name": project.name,
            "company_role": project.company_role,
            "manager_user_id": manager_user_id,
        },
        project_id=project.id,
    )
    try:
        add_project_member(
            session,
            project_id=project.id,
            user_id=manager_user_id,
            role=ProjectRole.MANAGER.value,
        )
    except (IneligibleMemberError, MemberUserNotFoundError) as exc:
        raise InvalidProjectManagerError(str(exc)) from exc
    from app.services.project_zones import ensure_whole_zone

    ensure_whole_zone(session, project.id)
    return project


def update_project(
    session: Session,
    project: Project,
    *,
    project_code: str | _Unset = UNSET,
    name: str | _Unset = UNSET,
    client_name: str | _Unset = UNSET,
    site_location: str | _Unset = UNSET,
    company_role: str | None | _Unset = UNSET,
    company_role_change_reason: str | None | _Unset = UNSET,
    planned_start_date: date | None | _Unset = UNSET,
    planned_completion_date: date | None | _Unset = UNSET,
) -> Project:
    """驗證所有傳入欄位後更新專案。

    改 ``company_role``（值與目前不同）時必須同時給原因（DOM-R76）；
    值沒有變動不需要原因，免得前端每次整包送出都被迫填原因。
    有欄位真的變動時，同一交易寫一筆 ``project.updated``，只記有變動
    的欄位（ALG-R09、ALG-R28）。
    """
    _require_registered_role(None if company_role is UNSET else company_role)
    fields: dict[str, object] = {
        field: value
        for field, value in {
            "project_code": project_code,
            "name": name,
            "client_name": client_name,
            "site_location": site_location,
            "company_role": company_role,
        }.items()
        if value is not UNSET
    }
    dates: dict[str, date | None] = {
        field: value
        for field, value in {
            "planned_start_date": planned_start_date,
            "planned_completion_date": planned_completion_date,
        }.items()
        if value is not UNSET
    }
    if not fields and not dates:
        raise ProjectUnchangedError("No Project fields were provided")
    operator = get_current_operator(session)
    fields.update(dates)
    candidate_values: dict[str, object] = {
        "project_code": project.project_code,
        "name": project.name,
        "client_name": project.client_name,
        "site_location": project.site_location,
        "company_role": project.company_role,
        "planned_start_date": project.planned_start_date,
        "planned_completion_date": project.planned_completion_date,
        "created_by": project.created_by,
        "updated_by": project.updated_by,
    }
    candidate_values.update(fields)
    try:
        Project(**candidate_values)
    except ValueError as exc:
        raise InvalidProjectFieldError from exc
    role_changed = (
        "company_role" in fields
        and fields["company_role"] != project.company_role
    )
    reason = (
        _checked_role_change_reason(company_role_change_reason)
        if role_changed
        else None
    )
    before = {
        field: getattr(project, field)
        for field, value in fields.items()
        if value != getattr(project, field)
    }
    for field, value in fields.items():
        setattr(project, field, value)
    project.updated_by = operator.id
    session.flush()
    if before:
        after = {field: fields[field] for field in before}
        if reason is not None:
            # 原因只進稽核的 after：它說明「為什麼改」，不是專案本身的
            # 屬性，不另開欄位保存。
            after["company_role_change_reason"] = reason
        record_audit_event(
            session,
            "project.updated",
            entity_id=project.id,
            before=before,
            after=after,
            project_id=project.id,
        )
    return project


def _require_registered_role(value: str | None) -> None:
    """DOM-R76：有給角色值時先查登記表，未登記丟專屬錯誤。

    必須在 model 驗證之前查：model 只會丟沒有欄位資訊的 ValueError，
    API 無法據此指出是哪個欄位錯。``None`` 交給呼叫端既有的檢查。
    """
    if value is not None and not is_company_role_registered(value):
        raise InvalidCompanyRoleError(
            f"company_role {value!r} is not a registered company role"
        )


def _checked_role_change_reason(
    reason: str | None | _Unset,
) -> str:
    """DOM-R76：缺原因或去空白後為空丟專用錯誤；過長丟欄位格式錯誤。

    回傳去除前後空白的原因，稽核與回應都用同一份，避免前端送的空白
    被寫進紀錄。
    """
    stripped = reason.strip() if isinstance(reason, str) else ""
    if not stripped:
        raise CompanyRoleReasonRequiredError(
            "company_role_change_reason is required when company_role "
            "changes (DOM-R76)"
        )
    if len(stripped) > COMPANY_ROLE_REASON_MAX_LENGTH:
        raise CompanyRoleReasonTooLongError(
            "company_role_change_reason must be at most "
            f"{COMPANY_ROLE_REASON_MAX_LENGTH} characters"
        )
    return stripped


def find_projects_by_code(
    session: Session, project_code: str
) -> Sequence[Project]:
    """Return every project with this code without changing rows."""
    with session.no_autoflush:
        return session.scalars(
            select(Project).where(Project.project_code == project_code)
        ).all()


def count_active_project_members(
    session: Session, project_ids: set[UUID]
) -> dict[UUID, int]:
    """委派 DOM-R77 的共用有效啟用成員計算。"""
    return _count_active_project_members(session, project_ids)


__all__ = [
    "COMPANY_ROLE_REASON_MAX_LENGTH",
    "CompanyRoleReasonRequiredError",
    "CompanyRoleReasonTooLongError",
    "InvalidCompanyRoleError",
    "InvalidProjectFieldError",
    "InvalidProjectManagerError",
    "ProjectUnchangedError",
    "count_active_project_members",
    "create_project",
    "find_projects_by_code",
    "update_project",
]
