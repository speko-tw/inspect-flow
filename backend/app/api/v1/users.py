"""Admin user management endpoints (DOM-R04, DOM-R45, AUT-R46)."""

import secrets
from collections.abc import Sequence
from datetime import datetime
from functools import partial
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.batch import (
    MAX_BATCH_ITEMS,
    BatchLimitedRequest,
    require_batch_size,
)
from app.api.errors import APIError, ErrorCode
from app.api.pagination import (
    ilike_contains,
    page_by_text_key,
    write_call,
)
from app.api.v1._management_errors import (
    management_api_error,
)
from app.auth import invitations
from app.auth.access import (
    calculate_effective_access,
    permission_gaps,
    require_admin,
    require_all_projects_management,
    require_people_management,
)
from app.auth.account_mail import (
    email_in_use,
    normalize_email,
    override_email,
    start_email_change,
)
from app.auth.dependencies import get_db
from app.auth.password_service import PasswordLengthError, set_password
from app.mail.settings import get_mail_settings
from app.models import (
    Company,
    Project,
    ProjectMember,
    User,
)
from app.project_roles import ROLE_NAMES
from app.services.account_status import effectively_active_user_clause
from app.services.audit import record_audit_event
from app.services.operator import get_current_operator
from app.services.user_lifecycle import (
    InvalidRestoreSelectionError,
    UserDeletionError,
    deactivation_check,
    delete_user,
    reactivate_user,
    reactivation_preview,
    unmanaged_project_ids,
    user_delete_impact,
)
from app.services.users import (
    BuiltInAccountModificationError,
    CompanyNotActiveError,
    ExternalBasicFieldModificationError,
    InvalidUserFieldError,
    LastActiveAdminRemovalError,
    UsernameChangePermissionError,
    UserNoLongerExistsError,
    can_manage_people_target,
    create_user,
    lock_user_for_mutation,
    people_management_user_filters,
    set_is_active,
    set_is_admin,
    update_user_manual,
)

router = APIRouter(
    prefix="/users",
    tags=["users"],
    dependencies=[Depends(require_people_management, scope="function")],
)
admin_lifecycle_router = APIRouter(prefix="/users", tags=["users"])
participating_projects_router = APIRouter(
    prefix="/users",
    tags=["users"],
)
management_rights_router = APIRouter(
    prefix="/users",
    tags=["users"],
    dependencies=[Depends(require_admin, scope="function")],
)
admin_router = APIRouter(
    prefix="/admin",
    tags=["users"],
    dependencies=[Depends(require_admin, scope="function")],
)
access_router = APIRouter(tags=["users"])

_DEFAULT_PAGE_SIZE = 50
_MAX_PAGE_SIZE = 100


class InvitationInfo(BaseModel):
    """待接受邀請的狀態摘要（AUT-R62、ADM-R88）。

    只有狀態、時間與安全的失敗類別碼；不含連結、token 或信件內容。
    ``queued`` 排隊中、``sent`` 已寄出且連結有效、``dry_run`` 只記模擬、
    ``failed`` 寄送失敗、``expired`` 連結已過期或失效、``revoked`` 已撤銷。
    """

    state: Literal["queued", "sent", "dry_run", "failed", "expired", "revoked"]
    last_sent_at: datetime | None = None
    expires_at: datetime | None = None
    failure_category: str | None = None


class UserResponse(BaseModel):
    """帳號清單與詳情共用的回應欄位，不含任何密碼資料。

    ``is_active``、``is_admin``、``is_system`` 讓畫面判斷哪些操作可用
    （DOM-R67）。
    """

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    username: str
    email: str | None
    name_zh: str | None
    name_en: str | None
    company_id: UUID | None
    department: str | None
    location: str | None
    employee_no: str | None
    extension_1: str | None
    extension_2: str | None
    mobile: str | None
    line_id: str | None
    wechat_id: str | None
    responsibilities: str | None
    auth_source: str
    is_active: bool
    is_admin: bool
    is_system: bool
    deleted_at: datetime | None = None
    # DOM-R96：可管理帳號者看得到驗證狀態與待本人確認的信箱。
    email_verified_at: datetime | None = None
    pending_email: str | None = None
    # DOM-R97：待接受邀請者尚未設定密碼、不能登入。
    account_activation: str = "ready"
    invitation: InvitationInfo | None = None


class UserListItemResponse(UserResponse):
    """ADM-R13、ADM-R47：清單與詳情共用公司名稱，避免依賴公司目錄。"""

    company_name: str | None
    management_rights: dict[str, bool]


class UserDeleteImpactResponse(BaseModel):
    """人員退場預覽的專案、未完成指派與唯一 PM 摘要。"""

    referenced_project_count: int
    incomplete_assignment_count: int
    sole_project_manager: bool


class DeleteUserRequest(BaseModel):
    """永久退場人員的確認本文，確認值必須是帳號 username。"""

    model_config = ConfigDict(extra="forbid")

    confirmation_name: str


class DeleteUserResponse(BaseModel):
    """回報人員已退場及本次採用實體移除或保留歷史列。"""

    id: UUID
    deleted: bool
    permanently_disabled: bool
    display_name: str
    physically_deleted: bool


class UserListResponse(BaseModel):
    """依搜尋條件與狀態篩選的人員目錄及全量計數。"""

    items: list[UserListItemResponse]
    next_cursor: str | None
    counts: dict[str, int]


class CreateUserRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    """Admin 新增帳號的請求本文（AUT-R20）。

    不帶密碼：臨時密碼由伺服器產生並只在建立回應回傳一次（ADM-R15、
    AUT-R36）。``is_admin`` 另行處理，見 :func:`add_user`。
    """

    username: str
    email: str
    name_zh: str
    name_en: str | None = None
    company_id: UUID | None = None
    department: str | None = None
    location: str | None = None
    employee_no: str | None = None
    extension_1: str | None = None
    extension_2: str | None = None
    mobile: str | None = None
    line_id: str | None = None
    wechat_id: str | None = None
    responsibilities: str | None = None
    is_admin: bool = False


class CreatedUserResponse(UserResponse):
    """郵件啟用時走邀請，``temporary_password`` 為空（AUT-R46）。"""

    temporary_password: str | None


class TemporaryPasswordResetResponse(BaseModel):
    user_id: UUID
    username: str
    temporary_password: str
    must_change_password: bool


class UpdateUserRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    """修改帳號資料的請求本文，只更新請求有帶的欄位。

    不含 ``company_id``：公司連結由 :class:`CompanyLinkRequest` 的
    獨立端點處理（ADM-R47 把兩者分成不同按鈕）。切換外部協作標記
    必須同時帶 ``confirm_external_transition``（DOM-R73）。
    """

    @model_validator(mode="before")
    @classmethod
    def ignore_legacy_appearance(cls, value: Any) -> Any:
        """依 AUT-R55 忽略舊管理編輯本文中的偏好欄位。"""
        if isinstance(value, dict) and "appearance" in value:
            value = value.copy()
            value.pop("appearance")
        return value

    username: str | None = None
    email: str | None = None
    name_zh: str | None = None
    name_en: str | None = None
    department: str | None = None
    location: str | None = None
    employee_no: str | None = None
    extension_1: str | None = None
    extension_2: str | None = None
    mobile: str | None = None
    line_id: str | None = None
    wechat_id: str | None = None
    responsibilities: str | None = None


class CompanyLinkRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    company_id: UUID | None
    department: str | None = None
    location: str | None = None
    employee_no: str | None = None


class AdminStatusRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    is_admin: bool


class ManagementRightsRequest(BaseModel):
    """設定 people、all_projects 與 templates 三種管理權。"""

    model_config = ConfigDict(extra="forbid")

    people: bool
    all_projects: bool
    templates: bool


class ManagementRightsResponse(BaseModel):
    """回傳目標人員目前的三種管理權。"""

    user_id: UUID
    management_rights: ManagementRightsRequest


class ActiveStatusRequest(BaseModel):
    is_active: bool


class RestoreSelection(BaseModel):
    """重新啟用時勾選要恢復的專案成員身分與任務建議指派；不接受舊
    模組權限、委派或權限組合欄位（ADM-R33）。
    """

    model_config = ConfigDict(extra="forbid")

    project_ids: list[UUID] = Field(
        default_factory=list, max_length=MAX_BATCH_ITEMS
    )
    task_ids: list[UUID] = Field(
        default_factory=list, max_length=MAX_BATCH_ITEMS
    )
    # 全部還原（ADM-R33、ADM-AC82）：人員管理者只看得到數量、不能逐項
    # 勾選，只能全部還原或全部不還原（對經理則只能全部還原）；Admin 兩種
    # 方式都可以，但不得同時給 restore_all 與逐項識別碼。
    restore_all: bool = False


class ReactivateRequest(BatchLimitedRequest):
    """Admin 依停用預覽勾選恢復帳號與允許的項目。"""

    restore: RestoreSelection


class BatchUserRestoreItem(BaseModel):
    user_id: UUID
    restore: RestoreSelection


class BatchActiveStatusRequest(BatchLimitedRequest):
    user_ids: list[UUID] = Field(max_length=MAX_BATCH_ITEMS)
    is_active: bool
    restore: list[BatchUserRestoreItem] = Field(
        default_factory=list, max_length=MAX_BATCH_ITEMS
    )


class BatchUserStatusResponse(BaseModel):
    """批次啟用或停用帳號後回傳的目標清單。"""

    items: list[UserResponse]


class LifecycleListResponse(BaseModel):
    items: list[dict[str, Any]]
    next_cursor: str | None


class EffectiveAccessUser(BaseModel):
    """有效權限查詢的目標帳號狀態。"""

    id: UUID
    is_active: bool
    is_admin: bool


class EffectiveProjectRole(BaseModel):
    """目標在指定專案持有的唯一固定角色。"""

    id: str
    name: str


class EffectiveAccessDiagnostic(BaseModel):
    """一個固定操作依固定角色與管理權計算後的判定。"""

    action: str
    allowed: bool
    missing_conditions: list[str]


class UserEffectiveAccessResponse(BaseModel):
    """管理端查詢他人於一個專案的有效權限（ADM-R45）。

    不回模組、委派、權限組合或權限碼來源。
    """

    user: EffectiveAccessUser
    management_grants: list[str]
    project_role: EffectiveProjectRole | None = None
    diagnostics: list[EffectiveAccessDiagnostic]


class ParticipatingProjectRole(BaseModel):
    """帳號在一個專案持有的固定角色。"""

    id: str
    name: str


class ParticipatingProject(BaseModel):
    """帳號參與的專案與角色摘要。"""

    id: UUID
    project_code: str
    name: str
    roles: list[ParticipatingProjectRole]


class UserParticipatingProjectsResponse(BaseModel):
    """一次回傳帳號參與專案，避免逐專案查成員。"""

    items: list[ParticipatingProject]


def _get_user(db: Session, user_id: UUID) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return user


def _ensure_general_user_target(actor: User, target: User) -> None:
    """P2 人員管理者不得讀寫系統管理員與內建帳號。"""
    if target.deleted_at is not None:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    if not can_manage_people_target(actor, target):
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)


_REACTIVATION_NEEDS_ADMIN_MESSAGE = "此人具有管理權，請洽系統管理員恢復"
_PENDING_NEEDS_ADMIN_MESSAGE = (
    "此帳號具有管理權，請洽系統管理員處理臨時密碼或更正 Email"
)


def _holds_management_right(target: User) -> bool:
    """目標是 Admin 或持有任一全域管理權。"""
    return (
        target.is_admin
        or target.can_manage_people
        or target.can_manage_all_projects
        or target.can_manage_templates
    )


def _ensure_admin_for_rights_holder(
    actor: User, target: User, code: ErrorCode, message: str
) -> None:
    """持有管理權的人，相關敏感操作只有 Admin 可做（負責人裁定 9 的
    同一道檢查，重新啟用與待接受帳號共用）。
    """
    if actor.is_admin or not _holds_management_right(target):
        return
    raise APIError(code, 403, details=[message])


def _ensure_reactivation_allowed(actor: User, target: User) -> None:
    """人員管理者可重新啟用一般人員（負責人裁定 9）；被啟用者是 Admin
    或持有任一管理權時只有 Admin 可以。
    """
    _ensure_admin_for_rights_holder(
        actor,
        target,
        ErrorCode.USER_REACTIVATION_REQUIRES_ADMIN,
        _REACTIVATION_NEEDS_ADMIN_MESSAGE,
    )


def _ensure_pending_account_change_allowed(actor: User, target: User) -> None:
    """待接受邀請的帳號若已持有管理權，改用臨時密碼與更正 Email 後
    重寄邀請只限 Admin（協調者判斷，非負責人裁定；比照重新啟用）。
    """
    if not invitations.is_pending(target):
        return
    _ensure_admin_for_rights_holder(
        actor,
        target,
        ErrorCode.USER_PENDING_MANAGEMENT_REQUIRES_ADMIN,
        _PENDING_NEEDS_ADMIN_MESSAGE,
    )


def _resolve_restore(
    actor: User, selection: RestoreSelection
) -> dict[str, Any]:
    """把請求的還原選擇轉成 Service 參數。

    Admin 可逐項勾選或全部還原，但不得兩者同時給；人員管理者看不到
    專案與任務名稱，只能「全部還原」或「全部不還原」，帶任何識別碼回
    422；對在任一專案擔任經理的人只能全部還原（不還原等於移出經理，
    只有 Admin 能處理，由 Service 判斷）。「全部還原」交給 Service 在
    鎖定目標後展開，這裡不先算清單。
    """
    has_ids = bool(selection.project_ids or selection.task_ids)
    if selection.restore_all and has_ids:
        raise APIError(
            ErrorCode.USER_RESTORE_SELECTION_INVALID,
            422,
            details=["全部還原與逐項勾選不能同時使用。"],
        )
    if not actor.is_admin and has_ids:
        raise APIError(
            ErrorCode.USER_RESTORE_SELECTION_INVALID,
            422,
            details=["人員管理者只能選擇全部還原或全部不還原。"],
        )
    return {
        "project_ids": selection.project_ids,
        "task_ids": selection.task_ids,
        "restore_all": selection.restore_all,
    }


def _lock_general_user_target(
    db: Session,
    actor: User,
    target: User,
    *,
    company_id: UUID | None = None,
) -> User:
    """先鎖定並刷新目標，再依最新管理身分判斷 P2 可見範圍。"""
    try:
        target = lock_user_for_mutation(db, target, company_id=company_id)
    except UserNoLongerExistsError as exc:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404) from exc
    _ensure_general_user_target(actor, target)
    return target


def _user_error(exc: Exception) -> APIError:
    """把帳號 Service 的業務例外轉成 API 錯誤，供前端對應專用訊息。

    多數回 422 加專用錯誤碼（內建帳號受保護 DOM-R06、最後一位 Admin
    DOM-R07、外部帳號以外部來源為準 DOM-R45 等）；只有修改帳號名稱的
    權限不足是 403（DOM-R45）。其餘落入共用的驗證失敗。
    """
    if isinstance(exc, UserNoLongerExistsError):
        return APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if isinstance(exc, BuiltInAccountModificationError):
        code = ErrorCode.USER_BUILTIN_PROTECTED
    elif isinstance(exc, LastActiveAdminRemovalError):
        code = ErrorCode.USER_LAST_ADMIN
    elif isinstance(exc, ExternalBasicFieldModificationError):
        code = ErrorCode.USER_EXTERNAL_MANAGED
    elif isinstance(exc, CompanyNotActiveError):
        code = ErrorCode.COMPANY_INACTIVE
    elif isinstance(exc, UsernameChangePermissionError):
        return APIError(ErrorCode.PERMISSION_DENIED, 403)
    elif isinstance(exc, PasswordLengthError):
        code = ErrorCode.AUTH_PASSWORD_INVALID
    else:
        code = ErrorCode.REQUEST_VALIDATION_FAILED
    field = getattr(exc, "field", None)
    return APIError(
        code,
        422,
        details=getattr(exc, "details", None),
        fields=(
            [
                {
                    "path": f"/{field}",
                    "code": f"field.{getattr(exc, 'code', 'invalid')}",
                }
            ]
            if field is not None
            else None
        ),
    )


_USER_BUSINESS_ERRORS: tuple[type[Exception], ...] = (
    UserNoLongerExistsError,
    BuiltInAccountModificationError,
    LastActiveAdminRemovalError,
    ExternalBasicFieldModificationError,
    CompanyNotActiveError,
    UsernameChangePermissionError,
    InvalidUserFieldError,
    PasswordLengthError,
)


def _check_company_exists(db: Session, company_id: UUID | None) -> None:
    if company_id is not None and db.get(Company, company_id) is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)


def _invitation_info(
    status: invitations.InvitationStatus | None,
) -> InvitationInfo | None:
    if status is None:
        return None
    return InvitationInfo(
        state=status.state,
        last_sent_at=status.last_sent_at,
        expires_at=status.expires_at,
        failure_category=status.failure_category,
    )


def _serialize_user_page(
    db: Session, users: Sequence[User]
) -> list[UserListItemResponse]:
    """Load page company labels in one query so list size adds no queries."""
    company_ids = {user.company_id for user in users if user.company_id}
    company_names = (
        dict(
            db.execute(
                select(Company.id, Company.name).where(
                    Company.id.in_(company_ids)
                )
            ).all()
        )
        if company_ids
        else {}
    )
    statuses = invitations.invitation_statuses(db, list(users))
    return [
        UserListItemResponse(
            **{
                **UserResponse.model_validate(user).model_dump(),
                "invitation": _invitation_info(statuses.get(user.id)),
            },
            company_name=(
                company_names.get(user.company_id)
                if user.company_id is not None
                else None
            ),
            management_rights={
                "people": user.can_manage_people,
                "all_projects": user.can_manage_all_projects,
                "templates": user.can_manage_templates,
            },
        )
        for user in users
    ]


@router.get("", response_model=UserListResponse)
def list_users(
    q: str | None = Query(default=None, max_length=256),
    company_id: UUID | None = None,
    is_active: bool | None = None,
    without_projects: bool = False,
    cursor: str | None = None,
    limit: int = Query(default=_DEFAULT_PAGE_SIZE, ge=1, le=_MAX_PAGE_SIZE),
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> UserListResponse:
    """依搜尋、公司與專案狀態分頁列出人員並回傳全量分段筆數。"""
    actor = get_current_operator(db)
    base_filters: list[Any] = []
    base_filters.extend(people_management_user_filters(actor))
    if company_id is not None:
        base_filters.append(User.company_id == company_id)
    if without_projects:
        base_filters.append(
            ~select(ProjectMember.id)
            .where(ProjectMember.user_id == User.id)
            .exists()
        )
    query = (q or "").strip()
    if query:
        base_filters.append(
            or_(
                ilike_contains(User.username, query),
                ilike_contains(User.name_zh, query),
                ilike_contains(User.name_en, query),
                ilike_contains(User.email, query),
                ilike_contains(User.employee_no, query),
                select(Company.id)
                .where(
                    Company.id == User.company_id,
                    ilike_contains(Company.name, query),
                )
                .exists(),
            )
        )
    count_row = db.execute(
        select(
            func.count(User.id).filter(User.deleted_at.is_(None)).label("all"),
            func.count(User.id)
            .filter(User.is_active.is_(True), User.deleted_at.is_(None))
            .label("active"),
            func.count(User.id)
            .filter(User.is_active.is_(False), User.deleted_at.is_(None))
            .label("inactive"),
            func.count(User.id)
            .filter(User.deleted_at.is_not(None))
            .label("deleted"),
        ).where(*base_filters)
    ).one()
    filters = list(base_filters)
    filters.append(User.deleted_at.is_(None))
    if is_active is not None:
        filters.append(User.is_active.is_(is_active))
    result = page_by_text_key(
        db,
        User,
        sort_key=User.username,
        key_name="username",
        cursor=cursor,
        limit=limit,
        serialize_batch=partial(_serialize_user_page, db),
        filters=filters,
    )
    return UserListResponse(
        **result,
        counts={
            key: int(count_row._mapping[key]) for key in count_row._mapping
        },
    )


@router.get(
    "/{user_id}/delete-impact",
    response_model=UserDeleteImpactResponse,
)
def get_user_delete_impact(
    user_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> UserDeleteImpactResponse:
    """回傳刪除前唯一專案經理與未完成指派影響。"""
    actor = get_current_operator(db)
    user = _get_user(db, user_id)
    _ensure_general_user_target(actor, user)
    return UserDeleteImpactResponse(**user_delete_impact(db, user))


@router.delete("/{user_id}", response_model=DeleteUserResponse)
def remove_user(
    user_id: UUID,
    body: DeleteUserRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> DeleteUserResponse:
    """依名稱確認、停用狀態與工程交接條件永久退場人員。"""
    actor = get_current_operator(db)
    user = _get_user(db, user_id)
    try:
        user = lock_user_for_mutation(db, user)
    except UserNoLongerExistsError as exc:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404) from exc
    if user.deleted_at is not None:
        return DeleteUserResponse(
            id=user.id,
            deleted=True,
            permanently_disabled=True,
            display_name="已刪除人員",
            physically_deleted=False,
        )
    _ensure_general_user_target(actor, user)
    if user.id == actor.id:
        raise APIError(
            ErrorCode.USER_DELETE_BLOCKED,
            409,
            details={"reason": "cannot_delete_self"},
        )
    try:
        physically_deleted = write_call(
            lambda: delete_user(
                db,
                user,
                confirmed_name=body.confirmation_name,
            ),
            error_mapper=management_api_error,
        )
    except UserDeletionError as exc:
        fields = (
            [{"path": f"/{exc.field}", "code": "field.invalid"}]
            if exc.field is not None
            else None
        )
        status_code = 422 if exc.field is not None else 409
        raise APIError(
            ErrorCode.USER_DELETE_BLOCKED,
            status_code,
            details={"reason": exc.reason},
            fields=fields,
        ) from exc
    return DeleteUserResponse(
        id=user_id,
        deleted=True,
        permanently_disabled=True,
        display_name="已刪除人員",
        physically_deleted=physically_deleted,
    )


@router.get("/{user_id}", response_model=UserListItemResponse)
def get_user(
    user_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> UserListItemResponse:
    """ADM-R47：單帳號也帶公司名稱，使用同一批次序列化入口防止口徑分歧。"""
    actor = get_current_operator(db)
    user = _get_user(db, user_id)
    if not actor.is_admin and (user.is_admin or user.is_system):
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return _serialize_user_page(db, [user])[0]


def _temporary_password() -> str:
    """#734 B2：以安全亂數產生可口述的 20 碼數字，保留開頭的零。"""
    return "".join(str(secrets.randbelow(10)) for _ in range(20))


@router.post("", response_model=CreatedUserResponse, status_code=201)
def add_user(
    body: CreateUserRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> CreatedUserResponse:
    """Admin 新增帳號（AUT-R20、AUT-R46）。

    郵件為 dry-run／on 時走邀請：帳號是待接受狀態、不設密碼，回應不含
    密碼或連結；off 時回傳只顯示一次的臨時密碼。帳號、``user.created``
    稽核、Admin 標記與邀請（或臨時密碼）在同一交易寫入（ALG-R31、
    AUT-R36）；回應標 ``no-store``，臨時密碼不留快取。
    """
    actor = get_current_operator(db)
    if body.is_admin and not actor.is_admin:
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    _check_company_exists(db, body.company_id)
    mail_settings = get_mail_settings()
    # KD-43、AUT-R46：首次設定精靈建立的第一位人員（此前沒有任何一般
    # 帳號）保留臨時密碼，不依賴郵件；其餘依郵件模式走邀請。
    has_ordinary_user = db.scalar(
        select(User.id).where(User.is_system.is_(False)).limit(1)
    )
    invite = mail_settings.mode != "off" and has_ordinary_user is not None

    def create_user_and_password() -> tuple[User, str | None]:
        user = create_user(db, **body.model_dump(exclude={"is_admin"}))
        # ALG-R31：與帳號、角色及臨時密碼同交易寫入，且不含密碼資料。
        record_audit_event(
            db,
            "user.created",
            entity_id=user.id,
            before=None,
            after={
                "username": user.username,
                "name_zh": user.name_zh,
                "email": user.email,
                "auth_source": user.auth_source,
            },
        )
        if body.is_admin:
            # 不經 create_user：set_is_admin 寫 user.admin_changed 稽核
            # （DOM-R22）。
            set_is_admin(db, user, True)
        if invite:
            # AUT-R46：本人點信中連結設定密碼；建帳者看不到密碼或連結。
            user.account_activation = invitations.PENDING
            db.flush()
            invitations.invite_created_user(
                db,
                user,
                mail_settings,
                ip=request.client.host if request.client else None,
            )
            return user, None
        password = _temporary_password()
        set_password(db, user, password, is_temporary=True)
        return user, password

    try:
        user, password = write_call(
            create_user_and_password,
            error_mapper=management_api_error,
        )
    except _USER_BUSINESS_ERRORS as exc:
        raise _user_error(exc) from exc
    response.headers["Cache-Control"] = "no-store"
    status = invitations.invitation_statuses(db, [user]).get(user.id)
    return CreatedUserResponse(
        **{
            **UserResponse.model_validate(user).model_dump(),
            "invitation": _invitation_info(status),
        },
        temporary_password=password,
    )


@admin_lifecycle_router.post(
    "/{user_id}/temporary-password",
    response_model=TemporaryPasswordResetResponse,
)
def reset_temporary_password(
    user_id: UUID,
    response: Response,
    actor: User = Depends(require_admin, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> TemporaryPasswordResetResponse:
    """Reset one local account password through AUT-R36 exactly once.

    僅 Admin 可重設；由路由層 ``require_admin`` 宣告，人員管理者
    即使通過人員管理權也會得到 403。
    """
    user = _get_user(db, user_id)
    try:
        user = lock_user_for_mutation(db, user)
    except UserNoLongerExistsError as exc:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404) from exc
    if user.deleted_at is not None:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    # ADM-R13、#414：沿用路由層已驗證的操作者，避免重複授權宣告。
    if user.id == actor.id:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["請到設定變更自己的密碼。"],
        )
    if user.is_system or user.auth_source != "local":
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    password = _temporary_password()
    if invitations.is_pending(user):
        # AUT-R46：待接受帳號改用臨時密碼，等同切換後備並撤銷邀請。
        write_call(
            lambda: invitations.switch_to_temporary_password(
                db, user, password
            ),
            error_mapper=management_api_error,
        )
    else:
        write_call(
            lambda: set_password(db, user, password, is_temporary=True),
            error_mapper=management_api_error,
        )
    response.headers["Cache-Control"] = "no-store"
    return TemporaryPasswordResetResponse(
        user_id=user.id,
        username=user.username,
        temporary_password=password,
        must_change_password=True,
    )


@router.patch("/{user_id}", response_model=UserListItemResponse)
def edit_user(
    user_id: UUID,
    body: UpdateUserRequest,
    request: Request,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> UserListItemResponse:
    """ADM-R47：寫入成功也回公司名稱，詳情可直接採用回應。"""
    actor = get_current_operator(db)
    user = _get_user(db, user_id)
    user = _lock_general_user_target(db, actor, user)
    fields = body.model_dump(exclude_unset=True)
    if (
        user.is_system
        and {
            "username",
            "name_zh",
            "name_en",
            "department",
            "location",
            "employee_no",
        }
        & fields.keys()
    ):
        raise APIError(ErrorCode.USER_BUILTIN_PROTECTED, 422)

    # AUT-R60、ADM-R88：郵件啟用時，已啟用帳號的 email 不能被直接覆寫，
    # 改成待本人確認；人員管理權不能用欄位更新繞過。
    pending_email = _pending_email_request(user, fields)
    if pending_email is not None:
        fields.pop("email")
    if _changes_email(user, fields):
        _ensure_pending_account_change_allowed(actor, user)
    # AUT-R60：尚未接受邀請的人還沒有本人可確認，誤植的信箱直接更正，
    # 並作廢舊邀請、向新信箱重寄。
    old_email = user.email
    was_pending = invitations.is_pending(user)

    def apply_edit() -> User:
        updated_user = (
            update_user_manual(db, user, **fields) if fields else user
        )
        if (
            was_pending
            and updated_user.email is not None
            and (old_email or "").lower() != updated_user.email.lower()
        ):
            if email_in_use(db, updated_user.email, updated_user):
                raise APIError(ErrorCode.USER_EMAIL_CONFLICT, 409)
            invitations.reissue_after_email_change(
                db,
                updated_user,
                get_mail_settings(),
                ip=request.client.host if request.client else None,
            )
        if pending_email is not None:
            if email_in_use(db, pending_email, updated_user):
                raise APIError(ErrorCode.USER_EMAIL_CONFLICT, 409)
            start_email_change(
                db,
                updated_user,
                pending_email,
                # 已登入的管理者：限流看帳號與收件信箱，不另計來源 IP。
                None,
                get_mail_settings(),
            )
        return updated_user

    try:
        updated = write_call(apply_edit, error_mapper=management_api_error)
        return _serialize_user_page(db, [updated])[0]
    except _USER_BUSINESS_ERRORS as exc:
        raise _user_error(exc) from exc


def _changes_email(user: User, fields: dict[str, Any]) -> bool:
    """請求是否把信箱改成與現值不同的值。"""
    raw = fields.get("email")
    if not isinstance(raw, str):
        return False
    return raw.strip().lower() != (user.email or "").lower()


def _pending_email_request(user: User, fields: dict[str, Any]) -> str | None:
    """回傳需走「待本人確認」的新 email；不需要時回 None。

    off、external、內建帳號與沒有變動都維持原本的直接更新行為。
    """
    if "email" not in fields or get_mail_settings().mode == "off":
        return None
    if user.auth_source != "local" or user.is_system:
        return None
    if invitations.is_pending(user):
        return None
    raw = fields["email"]
    if raw is None:
        return None
    try:
        email = normalize_email(raw)
    except APIError:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[{"path": "/email", "code": "field.invalid"}],
        ) from None
    if user.email is not None and email.lower() == user.email.lower():
        fields.pop("email")
        return None
    return email


class EmailOverrideRequest(BaseModel):
    """Admin 強制更正 email：必須明確確認影響（AUT-R60、ADM-R88）。"""

    model_config = ConfigDict(extra="forbid")

    email: str = Field(max_length=254)
    confirm: bool


@admin_lifecycle_router.post(
    "/{user_id}/email-overrides", response_model=UserListItemResponse
)
def override_user_email(
    user_id: UUID,
    body: EmailOverrideRequest,
    actor: User = Depends(require_admin, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> UserListItemResponse:
    """只限 Admin；清驗證、撤銷舊憑證與登入，並通知新舊信箱。"""
    if not body.confirm:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[{"path": "/confirm", "code": "field.required"}],
        )
    try:
        email = normalize_email(body.email)
    except APIError:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[{"path": "/email", "code": "field.invalid"}],
        ) from None
    user = _get_user(db, user_id)
    try:
        user = lock_user_for_mutation(db, user)
    except UserNoLongerExistsError as exc:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404) from exc
    if user.id == actor.id:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["請在個人設定變更自己的 email。"],
        )
    if invitations.is_pending(user):
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["尚未接受邀請的帳號請直接修改 Email，系統會重寄邀請。"],
        )
    try:
        updated = write_call(
            lambda: override_email(db, user, email, get_mail_settings()),
            error_mapper=management_api_error,
        )
        return _serialize_user_page(db, [updated])[0]
    except _USER_BUSINESS_ERRORS as exc:
        raise _user_error(exc) from exc


@router.post(
    "/{user_id}/invitations",
    response_model=UserListItemResponse,
    status_code=202,
)
def send_user_invitation(
    user_id: UUID,
    request: Request,
    response: Response,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> UserListItemResponse:
    """AUT-R62：寄送或重寄邀請；舊連結立即失效，回應不含連結。"""
    actor = get_current_operator(db)
    user = _get_user(db, user_id)
    user = _lock_general_user_target(db, actor, user)
    write_call(
        lambda: invitations.send_invitation(
            db,
            user,
            get_mail_settings(),
            ip=request.client.host if request.client else None,
        ),
        error_mapper=management_api_error,
    )
    response.headers["Cache-Control"] = "no-store"
    return _serialize_user_page(db, [user])[0]


@router.delete("/{user_id}/invitations", status_code=204)
def revoke_user_invitation(
    user_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> None:
    """AUT-R62：撤銷邀請；帳號維持待接受，可再寄或改用臨時密碼。"""
    actor = get_current_operator(db)
    user = _get_user(db, user_id)
    user = _lock_general_user_target(db, actor, user)
    write_call(
        lambda: invitations.revoke_invitation(db, user),
        error_mapper=management_api_error,
    )


@router.post(
    "/{user_id}/invitation-fallback",
    response_model=TemporaryPasswordResetResponse,
)
def switch_invitation_to_temporary_password(
    user_id: UUID,
    response: Response,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> TemporaryPasswordResetResponse:
    """AUT-R46：邀請寄不到時改用一次性臨時密碼，只在此回應顯示一次。

    人員管理權也可使用（與 Admin 專用的既有帳號重設不同）；邀請同時
    撤銷、帳號轉為可用，首次登入必須改密碼（AUT-R34、R36）。
    """
    actor = get_current_operator(db)
    user = _get_user(db, user_id)
    user = _lock_general_user_target(db, actor, user)
    _ensure_pending_account_change_allowed(actor, user)
    password = _temporary_password()
    write_call(
        lambda: invitations.switch_to_temporary_password(db, user, password),
        error_mapper=management_api_error,
    )
    response.headers["Cache-Control"] = "no-store"
    return TemporaryPasswordResetResponse(
        user_id=user.id,
        username=user.username,
        temporary_password=password,
        must_change_password=True,
    )


@router.put("/{user_id}/company", response_model=UserListItemResponse)
def link_company(
    user_id: UUID,
    body: CompanyLinkRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> UserListItemResponse:
    """ADM-R47：寫入成功也回公司名稱，詳情可直接採用回應。"""
    actor = get_current_operator(db)
    user = _get_user(db, user_id)
    fields = body.model_dump(exclude_unset=True)
    user = _lock_general_user_target(
        db, actor, user, company_id=body.company_id
    )
    _check_company_exists(db, body.company_id)
    if user.is_system and body.company_id != user.company_id:
        raise APIError(ErrorCode.USER_BUILTIN_PROTECTED, 422)
    try:
        updated = write_call(
            lambda: update_user_manual(db, user, **fields),
            error_mapper=management_api_error,
        )
        return _serialize_user_page(db, [updated])[0]
    except _USER_BUSINESS_ERRORS as exc:
        raise _user_error(exc) from exc


@admin_lifecycle_router.put(
    "/{user_id}/admin", response_model=UserListItemResponse
)
def change_admin_status(
    user_id: UUID,
    body: AdminStatusRequest,
    _actor: User = Depends(require_admin, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> UserListItemResponse:
    """ADM-R47：寫入成功也回公司名稱，詳情可直接採用回應。

    僅 Admin 可變更管理員身分，由路由層 ``require_admin`` 宣告。
    """
    user = _get_user(db, user_id)
    try:
        user = lock_user_for_mutation(db, user)
    except UserNoLongerExistsError as exc:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404) from exc
    if user.deleted_at is not None:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    if user.is_admin == body.is_admin:
        return _serialize_user_page(db, [user])[0]

    def update_admin_status() -> User:
        updated_user = set_is_admin(db, user, body.is_admin)
        return updated_user

    try:
        updated = write_call(
            update_admin_status,
            error_mapper=management_api_error,
        )
        return _serialize_user_page(db, [updated])[0]
    except _USER_BUSINESS_ERRORS as exc:
        raise _user_error(exc) from exc


@router.put("/{user_id}/active", response_model=UserListItemResponse)
def change_active_status(
    user_id: UUID,
    body: ActiveStatusRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> UserListItemResponse:
    """ADM-R47：寫入成功也回公司名稱，詳情可直接採用回應。"""
    actor = get_current_operator(db)
    user = _get_user(db, user_id)
    user = _lock_general_user_target(db, actor, user)
    # ADM-R13、#414：與批次、刪除一致，不能停用自己；內建帳號另由
    # Service 的內建保護回 user.builtin_protected，故不在此攔截。
    if not body.is_active and user.id == actor.id and not user.is_system:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["不能停用自己的帳號。"],
        )

    def update_active_status() -> User:
        updated_user = set_is_active(db, user, body.is_active)
        return updated_user

    try:
        if not body.is_active and user.is_active:
            pass
        elif body.is_active and not user.is_active:
            raise APIError(ErrorCode.USER_REACTIVATION_REQUIRED, 422)
        updated = write_call(
            update_active_status,
            error_mapper=management_api_error,
        )
        return _serialize_user_page(db, [updated])[0]
    except _USER_BUSINESS_ERRORS as exc:
        raise _user_error(exc) from exc


@router.post(":batch-active-status", response_model=BatchUserStatusResponse)
def batch_change_active_status(
    body: BatchActiveStatusRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> BatchUserStatusResponse:
    """Apply one account status to a batch in one transaction (ADM-R13)."""
    actor = get_current_operator(db)
    ids = body.user_ids
    require_batch_size(len(ids))
    # ADM-R13、#414：整批預檢，不能先停用其他人再發現選到了自己。
    if not body.is_active and get_current_operator(db).id in ids:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["不能批次停用自己的帳號。"],
        )
    if not ids or len(set(ids)) != len(ids):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    if not body.is_active and body.restore:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    targets = list(
        db.scalars(
            select(User)
            .where(User.id.in_(ids))
            .order_by(User.id)
            .with_for_update()
        )
    )
    if {user.id for user in targets} != set(ids):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    targets = [
        _lock_general_user_target(db, actor, user)
        for user in sorted(targets, key=lambda row: row.id)
    ]
    if not body.is_active and any(not user.is_active for user in targets):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    if body.is_active:
        # 具管理權者只有 Admin 能恢復，整批一律先檢查（裁定 9）。
        for user in targets:
            _ensure_reactivation_allowed(actor, user)

    restore_by_user = {item.user_id: item.restore for item in body.restore}
    if body.is_active and (
        len(restore_by_user) != len(body.restore)
        or set(restore_by_user) != set(ids)
        or any(user.is_active for user in targets)
    ):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)

    try:
        if body.is_active:
            changed = [
                reactivate_user(
                    db,
                    user_id=user.id,
                    **_resolve_restore(actor, restore_by_user[user.id]),
                )
                for user in targets
            ]
        else:
            changed = [set_is_active(db, user, False) for user in targets]
        return BatchUserStatusResponse(
            items=[UserResponse.model_validate(user) for user in changed]
        )
    except BuiltInAccountModificationError as exc:
        raise APIError(ErrorCode.USER_BUILTIN_PROTECTED, 422) from exc
    except LastActiveAdminRemovalError as exc:
        raise APIError(ErrorCode.USER_LAST_ADMIN, 422) from exc
    except InvalidRestoreSelectionError as exc:
        raise APIError(
            ErrorCode.USER_RESTORE_SELECTION_INVALID,
            422,
            details=exc.details,
        ) from exc


@admin_lifecycle_router.get("/{user_id}/deactivation-check")
def get_deactivation_check(
    user_id: UUID,
    actor: User = Depends(require_admin, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> dict[str, Any]:
    """列出停用此帳號後會失去啟用管理者的專案（DOM-R67）。

    僅 Admin 可讀取專案名稱；帳號不存在時回傳 404。停用帳號不會
    列出警示專案。
    """
    user = _get_user(db, user_id)
    _ensure_general_user_target(actor, user)
    projects = deactivation_check(db, user)
    return {
        "user_id": user.id,
        "last_manager_projects": [
            {
                "id": project.id,
                "project_code": project.project_code,
                "name": project.name,
            }
            for project in projects
        ],
    }


@admin_lifecycle_router.get("/{user_id}/reactivation-preview")
def get_reactivation_preview(
    user_id: UUID,
    actor: User = Depends(require_people_management, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> dict[str, Any]:
    """預覽停用帳號將恢復的專案角色（含經理數）、管理權與任務（DOM-R67）。

    Admin 與人員管理者可讀（裁定 9）；被啟用者具管理權時人員管理者回
    403；帳號不存在或仍啟用時分別回傳 404、422。
    """
    user = _get_user(db, user_id)
    _ensure_general_user_target(actor, user)
    _ensure_reactivation_allowed(actor, user)
    if user.is_active:
        raise APIError(ErrorCode.USER_REACTIVATION_REQUIRED, 422)
    return reactivation_preview(db, user, summary_only=not actor.is_admin)


@admin_lifecycle_router.post(
    "/{user_id}:reactivate", response_model=UserResponse
)
def restore_user(
    user_id: UUID,
    body: ReactivateRequest,
    actor: User = Depends(require_people_management, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> User:
    """依 Admin 選取的預覽項目重新啟用帳號（DOM-R67）。

    Admin 與人員管理者可呼叫（裁定 9）；被啟用者具管理權時人員管理者
    回 403；不存在的帳號回傳 404，無效選項回傳 422。
    """
    target = _get_user(db, user_id)
    _ensure_general_user_target(actor, target)
    _ensure_reactivation_allowed(actor, target)
    try:
        return write_call(
            lambda: reactivate_user(
                db,
                user_id=user_id,
                **_resolve_restore(actor, body.restore),
            ),
            error_mapper=management_api_error,
        )
    except InvalidRestoreSelectionError as exc:
        raise APIError(
            ErrorCode.USER_RESTORE_SELECTION_INVALID,
            422,
            details=exc.details,
        ) from exc


@management_rights_router.get(
    "/{user_id}/management-rights",
    response_model=ManagementRightsResponse,
)
def get_management_rights(
    user_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> ManagementRightsResponse:
    """回傳三種彼此獨立的全域管理權（ADM-R61）。"""
    user = _get_user(db, user_id)
    if user.deleted_at is not None:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    return ManagementRightsResponse(
        user_id=user.id,
        management_rights=ManagementRightsRequest(
            people=user.can_manage_people,
            all_projects=user.can_manage_all_projects,
            templates=user.can_manage_templates,
        ),
    )


@management_rights_router.put(
    "/{user_id}/management-rights",
    response_model=ManagementRightsResponse,
)
def put_management_rights(
    user_id: UUID,
    body: ManagementRightsRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> ManagementRightsResponse:
    """一次更新三種管理權，只對實際變更寫入稽核。"""
    user = _get_user(db, user_id)
    try:
        user = lock_user_for_mutation(db, user)
    except UserNoLongerExistsError as exc:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404) from exc
    if user.deleted_at is not None:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    before = [
        name
        for name, enabled in (
            ("people", user.can_manage_people),
            ("all_projects", user.can_manage_all_projects),
            ("templates", user.can_manage_templates),
        )
        if enabled
    ]
    after = [name for name, enabled in body.model_dump().items() if enabled]
    if before != after:

        def update_rights() -> None:
            user.can_manage_people = body.people
            user.can_manage_all_projects = body.all_projects
            user.can_manage_templates = body.templates
            user.updated_by = get_current_operator(db).id
            record_audit_event(
                db,
                "user.management_right_changed",
                entity_id=user.id,
                before={"management_rights": before},
                after={"management_rights": after},
            )

        write_call(update_rights, error_mapper=management_api_error)
    return ManagementRightsResponse(
        user_id=user.id,
        management_rights=body,
    )


_ACCESS_ACTIONS = (
    ("task_list", "inspection_task.read"),
    ("inspect_tasks", "inspection_task.inspect"),
    ("manage_project_members", "project_member.manage"),
)


@access_router.get(
    "/users/{user_id}/effective-access",
    response_model=UserEffectiveAccessResponse,
    response_model_exclude_none=True,
)
def get_user_effective_access(
    user_id: UUID,
    project_id: UUID | None = None,
    db: Session = Depends(get_db, scope="function"),  # noqa
    _actor: User = Depends(require_admin, scope="function"),  # noqa
) -> UserEffectiveAccessResponse:
    """依 ADM-R45 回傳目標在指定專案的唯讀有效權限診斷（僅 Admin）。

    只回管理權、該專案的唯一固定角色與動作判定，不回模組、委派、權限
    組合或權限碼來源。
    """
    target = _get_user(db, user_id)
    if target.deleted_at is not None:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    target_access = calculate_effective_access(
        db, user_id=target.id, project_id=project_id
    )
    role: str | None = None
    if project_id is not None:
        if project_id not in target_access.project_roles:
            raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
        role = target_access.project_role
    grants = [
        name
        for name, enabled in (
            ("people", target.can_manage_people),
            ("all_projects", target.can_manage_all_projects),
            ("templates", target.can_manage_templates),
        )
        if enabled
    ]
    diagnostics = []
    if project_id is not None:
        for action, code in _ACCESS_ACTIONS:
            missing = permission_gaps(target_access, project_codes=(code,))
            diagnostics.append(
                EffectiveAccessDiagnostic(
                    action=action,
                    allowed=not missing,
                    missing_conditions=["project_role"] if missing else [],
                )
            )
    diagnostics.append(
        EffectiveAccessDiagnostic(
            action="create_project",
            allowed=target_access.has_all_projects_management,
            missing_conditions=(
                []
                if target_access.has_all_projects_management
                else ["management_grant"]
            ),
        )
    )
    diagnostics.append(
        EffectiveAccessDiagnostic(
            action="manage_template_library",
            allowed=target_access.has_template_management,
            missing_conditions=(
                []
                if target_access.has_template_management
                else ["management_grant"]
            ),
        )
    )
    return UserEffectiveAccessResponse(
        user=EffectiveAccessUser(
            id=target.id,
            is_active=target.is_active,
            is_admin=target_access.is_admin,
        ),
        management_grants=grants,
        project_role=(
            EffectiveProjectRole(id=role, name=ROLE_NAMES[role])
            if role in ROLE_NAMES
            else None
        ),
        diagnostics=diagnostics,
    )


@participating_projects_router.get(
    "/{user_id}/participating-projects",
    response_model=UserParticipatingProjectsResponse,
)
def list_user_participating_projects(
    user_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
    _actor: User = Depends(require_admin, scope="function"),  # noqa
) -> UserParticipatingProjectsResponse:
    """Admin 以單一查詢讀取帳號參與專案與固定角色。"""
    target = db.get(User, user_id)
    if target is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)

    rows = db.execute(
        select(
            Project.id,
            Project.project_code,
            Project.name,
            ProjectMember.role,
        )
        .select_from(ProjectMember)
        .join(Project, Project.id == ProjectMember.project_id)
        .where(ProjectMember.user_id == target.id)
        .order_by(Project.project_code, Project.id)
    ).all()
    return UserParticipatingProjectsResponse(
        items=[
            ParticipatingProject(
                id=project_id,
                project_code=code,
                name=name,
                roles=(
                    [ParticipatingProjectRole(id=role, name=ROLE_NAMES[role])]
                    if role in ROLE_NAMES
                    else []
                ),
            )
            for project_id, code, name, role in rows
        ]
    )


@access_router.get("/admin/projects/unmanaged")
def list_unmanaged_projects(
    cursor: str | None = None,
    limit: int = Query(default=_DEFAULT_PAGE_SIZE, ge=1, le=_MAX_PAGE_SIZE),
    db: Session = Depends(get_db, scope="function"),  # noqa
    _actor: User = Depends(  # noqa
        require_all_projects_management, scope="function"
    ),
) -> LifecycleListResponse:
    """分頁列出沒有啟用中專案經理的專案（DOM-R67、ADM-R36）。

    Admin 與跨專案管理權者可呼叫（#1071：跨專案管理可替沒有經理的專案
    指定經理）；管理者資格依專案經理固定角色與帳號啟用狀態判定。
    """
    project_ids = unmanaged_project_ids(db)
    member_counts = (
        dict(
            db.execute(
                select(ProjectMember.project_id, func.count(ProjectMember.id))
                .join(User, User.id == ProjectMember.user_id)
                .where(
                    ProjectMember.project_id.in_(project_ids),
                    effectively_active_user_clause(),
                )
                .group_by(ProjectMember.project_id)
            ).all()
        )
        if project_ids
        else {}
    )
    result = page_by_text_key(
        db,
        Project,
        sort_key=Project.name,
        key_name="name",
        cursor=cursor,
        limit=limit,
        serialize=lambda project: {
            "id": project.id,
            "project_code": project.project_code,
            "name": project.name,
            "member_count": member_counts.get(project.id, 0),
        },
        filters=(Project.id.in_(project_ids),),
    )
    return LifecycleListResponse(**result)
