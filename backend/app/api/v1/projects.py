"""Project and project-member management API (DOM-R25, DOM-R40-R44)."""

from collections.abc import Sequence
from datetime import date
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field
from sqlalchemy import exists, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.batch import (
    MAX_BATCH_ITEMS,
    BatchLimitedRequest,
    require_batch_size,
)
from app.api.errors import APIError, ErrorCode, FieldErrorCode
from app.api.pagination import ilike_contains, page_by_text_key
from app.auth.access import (
    require_all_projects_management,
    require_login_access,
    require_project_permission,
)
from app.auth.dependencies import get_db
from app.company_roles import DEFAULT_COMPANY_ROLE
from app.models import (
    Company,
    Project,
    ProjectMember,
    User,
)
from app.project_roles import ROLE_DEFINITIONS, ROLE_NAMES
from app.services.account_status import effectively_active_user_clause
from app.services.permissions import calculate_effective_access
from app.services.planning_common import (
    PlanningError,
)
from app.services.project_members import (
    IneligibleMemberError,
    InvalidProjectRoleError,
    LastProjectManagerError,
    ManagerAlreadyAssignedError,
    ManagerChangeReasonRequiredError,
    ManagerChangeReasonTooLongError,
    ManagerProtectedError,
    ManagerTransferInvalidError,
    MemberNotFoundError,
    ProjectMemberError,
    SelfCreatedAccountAssignmentError,
    SelfManagerAssignmentError,
    SelfRoleChangeError,
    add_project_member,
    assign_project_manager,
    check_role,
    list_project_members,
    lock_project,
    remove_project_member,
    set_project_member_role,
    set_project_member_roles_batch,
    transfer_project_manager,
)
from app.services.project_workflow_summary import get_project_workflow_summary
from app.services.projects import (
    COMPANY_ROLE_REASON_MAX_LENGTH,
    CompanyRoleReasonRequiredError,
    CompanyRoleReasonTooLongError,
    InvalidCompanyRoleError,
    InvalidProjectFieldError,
    InvalidProjectManagerError,
    ProjectUnchangedError,
    count_active_project_members,
    create_project,
    find_projects_by_code,
    update_project,
)

router = APIRouter(prefix="/projects", tags=["projects"])
_PROJECT_PLANNING_READ_ACCESS = Depends(
    require_project_permission("project.read"), scope="function"
)
_PROJECT_READ_ACCESS = _PROJECT_PLANNING_READ_ACCESS
_PROJECT_UPDATE_ACCESS = require_project_permission("project.update")
# Admin 或跨專案管理權（只放行動作本身，不含專案內容，DOM-R60）。
_ALL_PROJECTS_ACCESS = Depends(
    require_all_projects_management, scope="function"
)
_PROJECT_MEMBER_ACCESS = Depends(
    require_project_permission(
        "project_member.manage", uuid_path_params=("user_id",)
    ),
    scope="function",
)
# DOM-R65：開專案限 Admin 或跨專案管理權；管理權不含專案內容（DOM-R60）。
_PROJECT_CREATE_ACCESS = require_all_projects_management


class ProjectWarning(BaseModel):
    code: Literal["project_code.duplicate"]


class ProjectResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    lifecycle_state: str
    project_code: str
    name: str
    client_name: str
    site_location: str
    # DOM-R76：本公司在這個案子的角色（登記表的值）。
    company_role: str
    planned_start_date: date | None
    planned_completion_date: date | None
    warnings: list[ProjectWarning] = Field(default_factory=list)


class ProjectListItemResponse(ProjectResponse):
    """ADM-AC09 專案清單列出的欄位與啟用成員數。"""

    member_count: int


class ProjectPlanningResponse(BaseModel):
    id: UUID
    lifecycle_state: str
    project_code: str
    name: str
    company_role: str
    planned_start_date: date | None
    planned_completion_date: date | None


class WorkflowCount(BaseModel):
    code: str
    count: int
    pending: bool


class WorkflowTaskCounts(BaseModel):
    DRAFT: int
    PENDING: int
    IN_PROGRESS: int
    COMPLETED: int
    CANCELLED: int


class WorkflowProjectIdentity(BaseModel):
    id: UUID
    lifecycle_state: str
    project_code: str
    name: str
    # IP-R30、ADM-R41：專案首頁顯示本公司角色，免另呼叫專案詳情。
    company_role: str


class ProjectWorkflowSummaryResponse(BaseModel):
    project: WorkflowProjectIdentity
    can_update_companies: bool
    can_manage_lifecycle: bool
    viewer_permission_codes: list[str]
    can_apply_templates: bool
    member_count: int
    inspection_item_count: int
    zone_count: int
    task_counts: WorkflowTaskCounts
    task_counts_visible: bool
    pending_reinspection_task_count: int
    draft_tasks_missing_assignee: int
    primary_step: str | None
    reports: dict[str, int]
    next_steps: list[WorkflowCount]


class ProjectListResponse(BaseModel):
    items: list[ProjectListItemResponse]
    next_cursor: str | None


class CreateProjectRequest(BaseModel):
    project_code: str
    name: str
    client_name: str
    site_location: str
    # DOM-R65：開專案必須指定一位專案經理，可指定自己。
    manager_user_id: UUID
    # DOM-R76：省略為 contractor；帶 null 或未登記的值回 422。
    company_role: str | None = DEFAULT_COMPANY_ROLE
    planned_start_date: date | None = None
    planned_completion_date: date | None = None


def _strip_reason(value: object) -> object:
    """非字串原樣交給 Pydantic 報型別錯誤；字串先去除前後空白。"""
    return value.strip() if isinstance(value, str) else value


class UpdateProjectRequest(BaseModel):
    """修改專案的請求本文，只更新請求有帶的欄位（DOM-R66）。

    ``company_role`` 的值有變動時必須帶 ``company_role_change_reason``
    （DOM-R76），驗證順序見下方欄位註解。
    """

    project_code: str | None = None
    name: str | None = None
    client_name: str | None = None
    site_location: str | None = None
    company_role: str | None = None
    # DOM-R76：改角色必填原因。先去除前後空白再套長度上限，所以：
    # - 全空白的原因不論多長，都變成空字串、由 Service 回專用錯誤碼
    #   ``project.company_role_reason_required``，不會被長度上限先擋成
    #   一般驗證錯誤；
    # - 去空白後超過 256 字元由 Pydantic 回帶欄位指標的 422
    #   （``/company_role_change_reason``），錯誤顯示在原因欄旁（ADM-R28）。
    company_role_change_reason: Annotated[
        str | None, BeforeValidator(_strip_reason)
    ] = Field(default=None, max_length=COMPANY_ROLE_REASON_MAX_LENGTH)
    planned_start_date: date | None = None
    planned_completion_date: date | None = None


class AddProjectMemberRequest(BaseModel):
    user_id: UUID
    role_id: str


class SetProjectMemberRoleRequest(BaseModel):
    """``reason`` 只有 Admin 降級專案經理時必填（裁定 2），其餘忽略。"""

    role_id: str
    reason: str | None = Field(default=None, max_length=500)


class BatchProjectMemberRoleItem(BaseModel):
    user_id: UUID
    role_id: str


class BatchProjectMemberRolesRequest(BatchLimitedRequest):
    items: list[BatchProjectMemberRoleItem] = Field(max_length=MAX_BATCH_ITEMS)


class ProjectMemberResponse(BaseModel):
    """成員與其唯一固定角色（DOM-R19）；``role_id`` 即角色鍵。"""

    id: UUID
    user_id: UUID
    username: str
    role_id: str | None
    role_name: str | None


class BatchProjectMemberRolesResponse(BaseModel):
    items: list[ProjectMemberResponse]


class ProjectRosterEntryResponse(BaseModel):
    """名冊的一筆成員；獨立於成員寫入回應，只含姓名、公司與角色，不含
    email 或電話（DOM-R70、ADM-R27，負責人裁定：名冊另立回應模型）。
    """

    id: UUID
    user_id: UUID
    username: str
    role_id: str | None
    role_name: str | None
    name_zh: str | None
    company_id: UUID | None
    company_name: str | None
    is_active: bool
    is_effectively_active: bool
    is_deleted: bool


class MemberCandidateResponse(BaseModel):
    """可加入專案的人員及成員選擇畫面需要的最小欄位。"""

    id: UUID
    username: str
    name_zh: str | None
    company_name: str | None


class MemberCandidateListResponse(BaseModel):
    items: list[MemberCandidateResponse]
    next_cursor: str | None


class FixedRoleResponse(BaseModel):
    """四個固定角色之一；沒有權限碼，只有白話說明（ADM-R21）。"""

    id: str
    name: str
    role_key: str
    description: str


class FixedRoleListResponse(BaseModel):
    items: list[FixedRoleResponse]
    next_cursor: str | None


class ManagerTransferRequest(BaseModel):
    """把經理責任轉給 ``to_user_id``。

    現任經理操作時 ``from_user_id`` 預設為本人；Admin 必須指定要交棒的
    現任經理。交棒者之後的角色預設為專案工程師。
    """

    to_user_id: UUID
    from_user_id: UUID | None = None
    previous_manager_role: str = "engineer"
    # 原經理退出專案（裁定 2）；為真時忽略 previous_manager_role。
    leave_project: bool = False
    # Admin 代為轉移（交棒者不是本人）時必填（裁定 2）。
    reason: str | None = Field(default=None, max_length=500)


class ManagerTransferResponse(BaseModel):
    """轉移後仍在專案內的成員；原經理退出時只有接任者。"""

    items: list[ProjectMemberResponse]


class ManagerAssignmentRequest(BaseModel):
    """代為指定專案經理的對象；可為任何啟用中人員，非成員會自動加入。"""

    user_id: UUID


def _company_role_field_error(exc: InvalidProjectFieldError) -> APIError:
    """把角色相關的欄位錯誤指到對應欄位（ADM-R28、API-R10）。

    前端據此把訊息放在角色欄或原因欄旁；其他欄位錯誤仍維持整體
    驗證失敗，不猜測位置。
    """
    if isinstance(exc, CompanyRoleReasonTooLongError):
        path, code = "/company_role_change_reason", FieldErrorCode.TOO_LONG
    else:
        path, code = "/company_role", FieldErrorCode.INVALID
    return APIError(
        ErrorCode.REQUEST_VALIDATION_FAILED,
        422,
        fields=[{"path": path, "code": code.value}],
    )


def _get_project(db: Session, project_id: UUID) -> Project:
    project = db.get(Project, project_id)
    if project is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return project


def _get_member(db: Session, project_id: UUID, user_id: UUID) -> ProjectMember:
    member = db.scalar(
        select(ProjectMember).where(
            ProjectMember.project_id == project_id,
            ProjectMember.user_id == user_id,
        )
    )
    if member is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return member


def _project_response(project: Project, is_duplicate: bool) -> ProjectResponse:
    warnings = (
        [ProjectWarning(code="project_code.duplicate")] if is_duplicate else []
    )
    return ProjectResponse(
        id=project.id,
        project_code=project.project_code,
        lifecycle_state=project.lifecycle_state,
        name=project.name,
        client_name=project.client_name,
        site_location=project.site_location,
        company_role=project.company_role,
        planned_start_date=project.planned_start_date,
        planned_completion_date=project.planned_completion_date,
        warnings=warnings,
    )


def _project_list_responses(
    db: Session,
    projects: Sequence[Project],
    duplicate_codes: set[str],
) -> list[ProjectListItemResponse]:
    """批次補上每個專案的有效啟用成員數與重複代號警告（ADM-R12）。

    成員數交給 :func:`count_active_project_members`（DOM-R77），整頁
    只查一次，不逐筆查詢；``duplicate_codes`` 由呼叫端先算好。
    """
    counts = count_active_project_members(
        db, {project.id for project in projects}
    )
    return [
        ProjectListItemResponse(
            **_project_response(
                project, project.project_code in duplicate_codes
            ).model_dump(),
            member_count=counts[project.id],
        )
        for project in projects
    ]


def _single_project_response(db: Session, project: Project) -> ProjectResponse:
    duplicates = find_projects_by_code(db, project.project_code)
    return _project_response(project, len(duplicates) > 1)


def _member_response(
    db: Session, member: ProjectMember
) -> ProjectMemberResponse:
    user = db.get(User, member.user_id)
    if user is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return ProjectMemberResponse(
        id=member.id,
        user_id=user.id,
        username=user.username,
        role_id=member.role,
        role_name=ROLE_NAMES.get(member.role) if member.role else None,
    )


def _member_detail_response(
    member: ProjectMember,
    user: User,
    company: Company | None,
    is_effectively_active: bool,
) -> ProjectRosterEntryResponse:
    """組出名冊成員，同時回原始 ``is_active`` 與有效狀態（ADM-R12）。"""
    return ProjectRosterEntryResponse(
        id=member.id,
        user_id=user.id,
        username=user.username,
        role_id=member.role,
        role_name=ROLE_NAMES.get(member.role) if member.role else None,
        name_zh=user.name_zh,
        company_id=user.company_id,
        company_name=company.name if company is not None else None,
        is_active=user.is_active,
        is_effectively_active=is_effectively_active,
        is_deleted=user.deleted_at is not None,
    )


def _member_candidate_responses(
    db: Session, users: Sequence[User]
) -> list[MemberCandidateResponse]:
    """批次組裝候選人的顯示欄位，避免逐筆查詢公司。"""
    company_ids = {user.company_id for user in users if user.company_id}
    companies = {
        company.id: company.name
        for company in db.scalars(
            select(Company).where(Company.id.in_(company_ids))
        )
    }
    return [
        MemberCandidateResponse(
            id=user.id,
            username=user.username,
            name_zh=user.name_zh,
            company_name=(
                companies.get(user.company_id) if user.company_id else None
            ),
        )
        for user in users
    ]


def _role_or_422(role_id: str) -> str:
    """固定角色鍵不合法回 422，錯誤指到 ``/role_id``（ADM-R20）。"""
    try:
        return check_role(role_id)
    except InvalidProjectRoleError as exc:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[
                {"path": "/role_id", "code": FieldErrorCode.INVALID.value}
            ],
        ) from exc


# 候選人搜尋（intents 07、ADM-R34）：關鍵字至少 2 字、一頁最多 20 筆，
# 避免用單字掃出整份人員名單。
_CANDIDATE_PAGE_SIZE = 20
_CANDIDATE_MIN_QUERY = 2


def _candidate_keyword(q: str | None) -> str:
    """去頭尾空白後回傳關鍵字；沒給或不足 2 字回 422 指到 ``/q``。

    候選清單一定要搜尋，不提供「列出全部人員」的用法（intents 07、
    ADM-R34；協調者決定採必填）。
    """
    keyword = (q or "").strip()
    if not keyword:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[{"path": "/q", "code": FieldErrorCode.REQUIRED.value}],
        )
    if len(keyword) < _CANDIDATE_MIN_QUERY:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[{"path": "/q", "code": FieldErrorCode.TOO_SHORT.value}],
        )
    return keyword


def _member_error(exc: ProjectMemberError) -> APIError:
    """把成員規則違反轉成對應的 HTTP 錯誤（DOM-R70、ADM-R26）。"""
    if isinstance(exc, MemberNotFoundError):
        return APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if isinstance(exc, SelfRoleChangeError):
        return APIError(ErrorCode.PROJECT_MEMBER_SELF_ROLE_CHANGE, 422)
    if isinstance(exc, ManagerProtectedError):
        return APIError(ErrorCode.PROJECT_MANAGER_PROTECTED, 422)
    if isinstance(exc, ManagerTransferInvalidError):
        return APIError(ErrorCode.PROJECT_MANAGER_TRANSFER_INVALID, 422)
    if isinstance(exc, ManagerAlreadyAssignedError):
        return APIError(ErrorCode.PROJECT_MANAGER_ALREADY_ASSIGNED, 409)
    if isinstance(exc, LastProjectManagerError):
        return APIError(ErrorCode.PROJECT_LAST_MANAGER, 422)
    if isinstance(exc, ManagerChangeReasonRequiredError):
        too_long = isinstance(exc, ManagerChangeReasonTooLongError)
        return APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[
                {
                    "path": "/reason",
                    "code": (
                        FieldErrorCode.TOO_LONG
                        if too_long
                        else FieldErrorCode.REQUIRED
                    ).value,
                }
            ],
        )
    if isinstance(exc, SelfCreatedAccountAssignmentError):
        return APIError(
            ErrorCode.PROJECT_MANAGER_SELF_CREATED_ACCOUNT,
            403,
            details=["跨專案管理不能指定自己建立的帳號當專案經理。"],
        )
    if isinstance(exc, SelfManagerAssignmentError):
        return APIError(ErrorCode.PERMISSION_DENIED, 403)
    if isinstance(exc, IneligibleMemberError | InvalidProjectRoleError):
        return APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    return APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)


def _member_conflict(exc: IntegrityError) -> bool:
    constraint = getattr(
        getattr(exc.orig, "diag", None), "constraint_name", None
    )
    details = str(exc.orig).lower()
    return constraint == "uq_project_members_project_id" or (
        "project_members.project_id, project_members.user_id" in details
    )


@router.get("", response_model=ProjectListResponse)
def list_projects(
    q: str | None = Query(default=None, max_length=256),
    cursor: str | None = None,
    limit: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db, scope="function"),  # noqa
    _user: User = _ALL_PROJECTS_ACCESS,
) -> ProjectListResponse:
    """分頁列出跨專案基本欄位，不附帶專案詳情或修改權限。

    依 domain-model 專案管理 API，Admin 與跨專案管理權者可讀全部清單；
    一般成員改用 ``GET /me/projects``。
    ``q`` 比對專案名稱與代號；依專案名稱排序並以 cursor 分頁，每筆帶
    ``member_count``（ADM-R12）。專案代號不要求唯一，重複的代號在該筆
    ``warnings`` 標 ``project_code.duplicate``，不拒絕。
    """
    filters = []
    query = (q or "").strip()
    if query:
        filters.append(
            or_(
                ilike_contains(Project.name, query),
                ilike_contains(Project.project_code, query),
            )
        )
    duplicate_codes = set(
        db.scalars(
            select(Project.project_code)
            .group_by(Project.project_code)
            .having(func.count(Project.id) > 1)
        )
    )
    result = page_by_text_key(
        db,
        Project,
        sort_key=Project.name,
        key_name="name",
        cursor=cursor,
        limit=limit,
        serialize_batch=lambda projects: _project_list_responses(
            db, projects, duplicate_codes
        ),
        filters=filters,
    )
    return ProjectListResponse(**result)


@router.get(
    "/manager-candidates",
    response_model=MemberCandidateListResponse,
)
def list_manager_candidates(
    cursor: str | None = None,
    limit: int = Query(
        default=_CANDIDATE_PAGE_SIZE, ge=1, le=_CANDIDATE_PAGE_SIZE
    ),
    q: str | None = Query(
        default=None,
        max_length=128,
        description="關鍵字，必填；去頭尾空白後至少 2 字，最多 128 字。",
    ),
    db: Session = Depends(get_db, scope="function"),  # noqa
    _user: User = _ALL_PROJECTS_ACCESS,
) -> MemberCandidateListResponse:
    """開專案與代為指定經理時可選的人員（DOM-R65、DOM-R70）。

    限 Admin 與跨專案管理權者；只回啟用、非系統帳號的名冊欄位（不含
    email 與電話），讓沒有人員管理權的跨專案管理者也能挑經理。
    """
    filters: list[Any] = [
        User.is_active.is_(True),
        User.is_system.is_(False),
        User.deleted_at.is_(None),
        # DOM-R97：經理候選須已接受邀請、可登入履責。
        User.account_activation == "ready",
    ]
    keyword = _candidate_keyword(q)
    filters.append(
        or_(
            ilike_contains(User.username, keyword),
            ilike_contains(User.name_zh, keyword),
        )
    )
    result = page_by_text_key(
        db,
        User,
        sort_key=User.username,
        key_name="username",
        cursor=cursor,
        limit=limit,
        serialize_batch=lambda rows: _member_candidate_responses(db, rows),
        filters=filters,
    )
    return MemberCandidateListResponse(**result)


@router.get("/{project_id}")
def get_project(
    project_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
    user: User = _PROJECT_PLANNING_READ_ACCESS,
) -> ProjectResponse | ProjectPlanningResponse:
    """回傳專案基本資料；有有效修改權者可讀完整欄位（DOM-R66）。"""
    project = _get_project(db, project_id)
    access = calculate_effective_access(
        db, user_id=user.id, project_id=project.id
    )
    if user.is_admin or "project.update" in access.project_permissions:
        return _single_project_response(db, project)
    return ProjectPlanningResponse(
        id=project.id,
        project_code=project.project_code,
        lifecycle_state=project.lifecycle_state,
        name=project.name,
        company_role=project.company_role,
        planned_start_date=project.planned_start_date,
        planned_completion_date=project.planned_completion_date,
    )


@router.get(
    "/{project_id}/workflow-summary",
    response_model=ProjectWorkflowSummaryResponse,
)
def get_workflow_summary(
    project_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
    user: User = Depends(require_login_access, scope="function"),  # noqa
) -> ProjectWorkflowSummaryResponse:
    """Return aggregate workflow counts to members with project read access."""
    if user.is_admin:
        _get_project(db, project_id)
    try:
        summary = get_project_workflow_summary(
            db,
            project_id=project_id,
        )
    except PlanningError as exc:
        if exc.code == "authorization.forbidden":
            raise APIError(ErrorCode.PERMISSION_DENIED, 403) from exc
        if exc.code == ErrorCode.RESOURCE_NOT_FOUND.value:
            raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404) from exc
        raise
    return ProjectWorkflowSummaryResponse(
        project=WorkflowProjectIdentity(**summary["project"]),
        can_update_companies=summary["can_update_companies"],
        can_manage_lifecycle=summary["can_manage_lifecycle"],
        viewer_permission_codes=summary["viewer_permission_codes"],
        can_apply_templates=summary["can_apply_templates"],
        member_count=summary["member_count"],
        inspection_item_count=summary["inspection_item_count"],
        zone_count=summary["zone_count"],
        task_counts=WorkflowTaskCounts(**summary["task_counts"]),
        task_counts_visible=summary["task_counts_visible"],
        pending_reinspection_task_count=(
            summary["pending_reinspection_task_count"]
        ),
        draft_tasks_missing_assignee=summary["draft_tasks_missing_assignee"],
        primary_step=summary["primary_step"],
        reports=summary["reports"],
        next_steps=[WorkflowCount(**step) for step in summary["next_steps"]],
    )


@router.post(
    "",
    response_model=ProjectResponse,
    status_code=201,
)
def add_project(
    body: CreateProjectRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
    caller: User = Depends(_PROJECT_CREATE_ACCESS, scope="function"),  # noqa
) -> ProjectResponse:
    """新增專案，限 Admin 或跨專案管理權（DOM-R65）。

    必須在同一交易指定一位專案經理（``manager_user_id``），可以是
    操作者自己；管理權本身不使操作者成為成員。
    """
    try:
        project = create_project(db, **body.model_dump())
    except InvalidProjectManagerError as exc:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[
                {
                    "path": "/manager_user_id",
                    "code": FieldErrorCode.INVALID.value,
                }
            ],
        ) from exc
    except InvalidCompanyRoleError as exc:
        raise _company_role_field_error(exc) from exc
    except InvalidProjectFieldError as exc:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
    return _single_project_response(db, project)


@router.patch(
    "/{project_id}",
    response_model=ProjectResponse,
    dependencies=[Depends(_PROJECT_UPDATE_ACCESS, scope="function")],
)
def edit_project(
    project_id: UUID,
    body: UpdateProjectRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> ProjectResponse:
    """修改有有效專案權限的專案並記錄變更（DOM-R66）。"""
    project = _get_project(db, project_id)
    fields = body.model_dump(exclude_unset=True)
    if any(
        fields.get(field, "set") is None
        for field in (
            "project_code",
            "name",
            "client_name",
            "site_location",
            "company_role",
        )
    ):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    try:
        update_project(db, project, **fields)
    except CompanyRoleReasonRequiredError as exc:
        raise APIError(
            ErrorCode.PROJECT_COMPANY_ROLE_REASON_REQUIRED, 422
        ) from exc
    except (InvalidCompanyRoleError, CompanyRoleReasonTooLongError) as exc:
        raise _company_role_field_error(exc) from exc
    except (InvalidProjectFieldError, ProjectUnchangedError) as exc:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
    return _single_project_response(db, project)


@router.get(
    "/{project_id}/members",
    response_model=list[ProjectRosterEntryResponse],
    dependencies=[_PROJECT_READ_ACCESS],
)
def list_members(
    project_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> list[ProjectRosterEntryResponse]:
    """列出專案名冊（姓名、公司、固定角色），不分頁；專案成員與 Admin
    可讀，不含 email 與電話（DOM-R70）。
    """
    _get_project(db, project_id)
    members = list_project_members(db, project_id)
    if not members:
        return []
    user_rows = db.execute(
        select(
            User,
            Company,
            effectively_active_user_clause().label("is_effectively_active"),
        )
        .outerjoin(Company, Company.id == User.company_id)
        .where(User.id.in_(member.user_id for member in members))
    ).all()
    users = {
        user.id: (user, company, is_effectively_active)
        for user, company, is_effectively_active in user_rows
    }
    if any(member.user_id not in users for member in members):
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return [
        _member_detail_response(member, *users[member.user_id])
        for member in members
    ]


@router.get(
    "/{project_id}/member-candidates",
    response_model=MemberCandidateListResponse,
)
def list_member_candidates(
    project_id: UUID,
    cursor: str | None = None,
    limit: int = Query(
        default=_CANDIDATE_PAGE_SIZE, ge=1, le=_CANDIDATE_PAGE_SIZE
    ),
    q: str | None = Query(
        default=None,
        max_length=128,
        description="關鍵字，必填；去頭尾空白後至少 2 字，最多 128 字。",
    ),
    db: Session = Depends(get_db, scope="function"),  # noqa
    user: User = _PROJECT_MEMBER_ACCESS,
) -> MemberCandidateListResponse:
    """列出啟用、非系統帳號且尚未加入專案的人員，包含跨公司候選人。"""
    _get_project(db, project_id)
    filters = [
        User.is_active.is_(True),
        User.is_system.is_(False),
        User.deleted_at.is_(None),
        ~exists().where(
            ProjectMember.project_id == project_id,
            ProjectMember.user_id == User.id,
        ),
    ]
    keyword = _candidate_keyword(q)
    filters.append(
        or_(
            ilike_contains(User.username, keyword),
            ilike_contains(User.name_zh, keyword),
        )
    )
    result = page_by_text_key(
        db,
        User,
        sort_key=User.username,
        key_name="username",
        cursor=cursor,
        limit=limit,
        serialize_batch=lambda rows: _member_candidate_responses(db, rows),
        filters=filters,
    )
    return MemberCandidateListResponse(**result)


def _fixed_roles() -> list[FixedRoleResponse]:
    return [
        FixedRoleResponse(
            id=item.key,
            name=item.name,
            role_key=item.key,
            description=item.description,
        )
        for item in ROLE_DEFINITIONS
    ]


@router.get(
    "/{project_id}/roles",
    response_model=FixedRoleListResponse,
    dependencies=[_PROJECT_READ_ACCESS],
)
def list_project_roles(
    project_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> FixedRoleListResponse:
    """唯讀列出四個固定角色（依層級由低到高）；專案成員與 Admin 可讀，
    不提供任何角色寫入（DOM-R20）。
    """
    _get_project(db, project_id)
    return FixedRoleListResponse(items=_fixed_roles(), next_cursor=None)


@router.get(
    "/{project_id}/assignable-roles",
    response_model=FixedRoleListResponse,
)
def list_assignable_roles(
    project_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
    _caller: User = _PROJECT_MEMBER_ACCESS,
) -> FixedRoleListResponse:
    """成員指派畫面的角色選項：固定四角色，無權限碼、可指派旗標或
    外部旗標（ADM-R26）。
    """
    _get_project(db, project_id)
    return FixedRoleListResponse(items=_fixed_roles(), next_cursor=None)


@router.post(
    "/{project_id}/members",
    response_model=ProjectMemberResponse,
    status_code=201,
)
def add_member(
    project_id: UUID,
    body: AddProjectMemberRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
    caller: User = _PROJECT_MEMBER_ACCESS,
) -> ProjectMemberResponse:
    """加入專案成員並指定恰一個固定角色，限專案經理與 Admin
    （``project_member.manage``，DOM-R70）。已是成員回 409。
    """
    _get_project(db, project_id)
    role = _role_or_422(body.role_id)
    user = db.get(User, body.user_id)
    if user is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if (
        db.scalar(
            select(ProjectMember.id).where(
                ProjectMember.project_id == project_id,
                ProjectMember.user_id == user.id,
            )
        )
        is not None
    ):
        raise APIError(ErrorCode.PROJECT_MEMBER_CONFLICT, 409)
    try:
        member = add_project_member(
            db, project_id=project_id, user_id=user.id, role=role
        )
    except IntegrityError as exc:
        if not _member_conflict(exc):
            raise
        raise APIError(ErrorCode.PROJECT_MEMBER_CONFLICT, 409) from exc
    except ProjectMemberError as exc:
        raise _member_error(exc) from exc
    return _member_response(db, member)


@router.put(
    "/{project_id}/members/{user_id}/roles",
    response_model=ProjectMemberResponse,
)
def edit_member_role(
    project_id: UUID,
    user_id: UUID,
    body: SetProjectMemberRoleRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
    caller: User = _PROJECT_MEMBER_ACCESS,
) -> ProjectMemberResponse:
    """以單一固定角色取代成員的角色，限專案經理與 Admin。

    不能改自己；降級經理只有 Admin 可以，須帶 ``reason`` 且專案仍要有
    另一位啟用中經理，經理之間不能互相降級，換人用 ``manager-transfer``。
    """
    member = _get_member(db, project_id, user_id)
    role = _role_or_422(body.role_id)
    try:
        set_project_member_role(
            db,
            member,
            role,
            actor_user_id=caller.id,
            reason=body.reason,
        )
    except ProjectMemberError as exc:
        raise _member_error(exc) from exc
    return _member_response(db, member)


@router.post(
    "/{project_id}/members:batch-roles",
    response_model=BatchProjectMemberRolesResponse,
)
def batch_edit_member_roles(
    project_id: UUID,
    body: BatchProjectMemberRolesRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
    caller: User = _PROJECT_MEMBER_ACCESS,
) -> BatchProjectMemberRolesResponse:
    """Replace selected members' single role atomically (ADM-R13)."""
    require_batch_size(len(body.items))
    _get_project(db, project_id)
    user_ids = [item.user_id for item in body.items]
    if not body.items or len(set(user_ids)) != len(user_ids):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    roles = {item.user_id: _role_or_422(item.role_id) for item in body.items}

    # 鎖順序與單筆操作相同：先鎖專案列，再鎖成員列，避免兩個請求互相
    # 等待造成死結。
    try:
        lock_project(db, project_id)
    except ProjectMemberError as exc:
        raise _member_error(exc) from exc
    members = list(
        db.scalars(
            select(ProjectMember)
            .where(
                ProjectMember.project_id == project_id,
                ProjectMember.user_id.in_(user_ids),
            )
            .order_by(ProjectMember.user_id)
            .with_for_update()
        )
    )
    members_by_user_id = {member.user_id: member for member in members}
    if set(members_by_user_id) != set(user_ids):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    try:
        set_project_member_roles_batch(
            db,
            [
                (members_by_user_id[user_id], roles[user_id])
                for user_id in sorted(user_ids, key=str)
            ],
            actor_user_id=caller.id,
        )
    except ProjectMemberError as exc:
        raise _member_error(exc) from exc
    return BatchProjectMemberRolesResponse(
        items=[
            _member_response(db, members_by_user_id[user_id])
            for user_id in user_ids
        ]
    )


@router.delete(
    "/{project_id}/members/{user_id}",
    status_code=204,
)
def remove_member(
    project_id: UUID,
    user_id: UUID,
    reason: str | None = Query(default=None, max_length=500),
    db: Session = Depends(get_db, scope="function"),  # noqa
    caller: User = _PROJECT_MEMBER_ACCESS,
) -> None:
    """移出成員，限專案經理與 Admin。

    移出經理只有 Admin 可以：須帶 ``reason`` 且專案仍要有另一位啟用中
    經理（DOM-R67，裁定 2）。
    """
    member = _get_member(db, project_id, user_id)
    try:
        remove_project_member(
            db, member, actor_user_id=caller.id, reason=reason
        )
    except ProjectMemberError as exc:
        raise _member_error(exc) from exc


@router.post(
    "/{project_id}/manager-transfer",
    response_model=ManagerTransferResponse,
)
def manager_transfer(
    project_id: UUID,
    body: ManagerTransferRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
    caller: User = _PROJECT_MEMBER_ACCESS,
) -> ManagerTransferResponse:
    """同一交易把專案經理責任轉給另一位現有成員（DOM-R67）。

    現任經理操作時交棒者是本人；Admin 須帶 ``from_user_id``。
    """
    _get_project(db, project_id)
    from_user_id = body.from_user_id
    if from_user_id is None:
        if caller.is_admin:
            raise APIError(
                ErrorCode.REQUEST_VALIDATION_FAILED,
                422,
                fields=[
                    {
                        "path": "/from_user_id",
                        "code": FieldErrorCode.REQUIRED.value,
                    }
                ],
            )
        from_user_id = caller.id
    elif not caller.is_admin and from_user_id != caller.id:
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    # Admin 代別人交棒等於替他移出經理責任：須填原因並寫稽核。
    acting_for_other = caller.is_admin and from_user_id != caller.id
    if acting_for_other and not (body.reason or "").strip():
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[
                {
                    "path": "/reason",
                    "code": FieldErrorCode.REQUIRED.value,
                }
            ],
        )
    try:
        source, target = transfer_project_manager(
            db,
            project_id=project_id,
            from_user_id=from_user_id,
            to_user_id=body.to_user_id,
            previous_manager_role=(
                None
                if body.leave_project
                else _role_or_422(body.previous_manager_role)
            ),
            reason=body.reason if acting_for_other else None,
        )
    except ProjectMemberError as exc:
        raise _member_error(exc) from exc
    kept = [source] if source is not None else []
    return ManagerTransferResponse(
        items=[_member_response(db, member) for member in (*kept, target)]
    )


@router.post(
    "/{project_id}/manager-assignment",
    response_model=ProjectMemberResponse,
    status_code=201,
)
def manager_assignment(
    project_id: UUID,
    body: ManagerAssignmentRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
    caller: User = _ALL_PROJECTS_ACCESS,
) -> ProjectMemberResponse:
    """專案沒有啟用中經理時，由 Admin 或跨專案管理者代為指定。

    對象可為任何啟用中人員（非成員自動加入）；不能指定自己（403）；
    跨專案管理者不能指定自己建立的帳號（403，Admin 不受限）；已有啟用中
    經理回 409。管理權只放行這個動作，
    不使操作者成為成員或取得專案內容（DOM-R60、DOM-R70）。
    """
    _get_project(db, project_id)
    try:
        member = assign_project_manager(
            db,
            project_id=project_id,
            user_id=body.user_id,
            actor_user_id=caller.id,
        )
    except IntegrityError as exc:
        # 並行加入同一人時由唯一限制擋下，與 add_member 一致回 409。
        if not _member_conflict(exc):
            raise
        raise APIError(ErrorCode.PROJECT_MEMBER_CONFLICT, 409) from exc
    except ProjectMemberError as exc:
        raise _member_error(exc) from exc
    return _member_response(db, member)


__all__ = ["router"]
