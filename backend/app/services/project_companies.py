"""專案公司集合：集中候選範圍、差異驗證與原子修訂（DOM-R84）。"""

from uuid import UUID

from sqlalchemy import ColumnElement, or_, select, update
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.dependencies import get_request_effective_access_cache
from app.models import (
    Company,
    Project,
    ProjectCompany,
    ProjectCompanySet,
    User,
)
from app.models.project_companies import COMPANY_ROLE_KEYS
from app.services.audit import record_audit_event
from app.services.permissions import calculate_effective_access
from app.services.project_lifecycle import (
    LifecycleError,
    require_project_writable,
)


def candidate_scope(project_id: UUID, caller: User):
    """唯一候選範圍來源；日後放寬搜尋只調整此處（#922 待決）。"""
    eligible: list[ColumnElement[bool]] = [
        Company.is_active.is_(True),
        Company.deleted_at.is_(None),
    ]
    if not caller.is_admin:
        related = select(ProjectCompany.company_id).where(
            ProjectCompany.project_id == project_id
        )
        eligible.append(
            or_(Company.id.in_(related), Company.id == caller.company_id)
        )
    return eligible


def require_company_access(
    db: Session, project_id: UUID, caller: User, *, write: bool = False
) -> Project:
    """固定角色檢查：唯讀成員以上可讀、工程師以上可改；管理權不放行。"""
    # DOM-R84：等待專案鎖期間可能撤權或換公司，不沿用登入時的旗標。
    db.refresh(caller)
    cache = get_request_effective_access_cache()
    if cache is not None:
        cache.clear()
    access = calculate_effective_access(
        db, user_id=caller.id, project_id=project_id
    )
    code = "project.update" if write else "project.read"
    if not access.is_active or (
        not access.is_admin and code not in access.project_permissions
    ):
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    project = db.get(Project, project_id)
    if project is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return project


def get_company_set(db: Session, project_id: UUID) -> dict:
    """GET 不建立資料；零修訂代表從未修改的空集合。"""
    # 單一 SELECT 取 revision 與關係，避免並行 GET 讀到不同提交版本。
    rows = db.execute(
        select(ProjectCompanySet.revision, ProjectCompany, Company)
        .select_from(Project)
        .outerjoin(
            ProjectCompanySet, ProjectCompanySet.project_id == Project.id
        )
        .outerjoin(ProjectCompany, ProjectCompany.project_id == Project.id)
        .outerjoin(Company, Company.id == ProjectCompany.company_id)
        .where(Project.id == project_id)
        .order_by(ProjectCompany.role_key)
    ).all()
    return {
        "revision": (rows[0][0] or 0) if rows else 0,
        "items": [
            {
                "role_key": row.role_key,
                "company_id": company.id,
                "company_name": company.name,
                "company_is_active": company.is_active,
                "company_deleted_at": company.deleted_at,
            }
            for _, row, company in rows
            if row is not None and company is not None
        ],
    }


def replace_company_set(
    db: Session,
    project_id: UUID,
    caller: User,
    *,
    expected_revision: int,
    items: list[tuple[str, UUID]],
) -> dict:
    """CAS、公司狀態重驗與稽核共用呼叫端交易；不自行提交。

    先以無值異動的 UPDATE 序列化初次建立集合，SQLite 也生效；不使用
    FOR UPDATE。公司列按 UUID 鎖定後才重驗，以免檢查與停用／退場競爭。
    與生命週期共用交易鎖；公司設定供結案後報告使用，僅封存拒絕。
    """
    require_company_access(db, project_id, caller, write=True)
    try:
        require_project_writable(db, project_id, companies=True)
    except LifecycleError as exc:
        raise APIError(ErrorCode(exc.code), exc.status) from exc
    db.connection().execute(
        update(Project)
        .where(Project.id == project_id)
        .values(updated_at=Project.updated_at, updated_by=Project.updated_by)
    )
    # 鎖後重新查詢，不沿用依賴階段的授權快取。
    require_company_access(db, project_id, caller, write=True)
    before = get_company_set(db, project_id)
    if before["revision"] != expected_revision:
        raise APIError(ErrorCode.PROJECT_COMPANY_REVISION_CONFLICT, 409)
    submitted = dict(items)
    if len(submitted) != len(items) or any(
        role not in COMPANY_ROLE_KEYS for role in submitted
    ):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    current = {row["role_key"]: row["company_id"] for row in before["items"]}
    changed = {
        company_id
        for role, company_id in items
        if current.get(role) != company_id
    }
    for company_id in sorted(changed, key=str):
        # 與公司停用／刪除共用公司列鎖。Core update 不觸發 ORM onupdate。
        db.connection().execute(
            update(Company)
            .where(Company.id == company_id)
            .values(
                updated_at=Company.updated_at, updated_by=Company.updated_by
            )
        )
        allowed = db.scalar(
            select(Company.id).where(
                Company.id == company_id, *candidate_scope(project_id, caller)
            )
        )
        if allowed is None:
            raise APIError(
                ErrorCode.REQUEST_VALIDATION_FAILED,
                422,
                fields=[
                    {
                        "path": f"/items/{index}/company_id",
                        "code": "field.invalid",
                    }
                    for index, (role, value) in enumerate(items)
                    # 原本就保留的關係不是這次選的，不標成不能選用。
                    if value == company_id and current.get(role) != value
                ],
            )
    if current == submitted:
        return before
    collection = db.get(ProjectCompanySet, project_id)
    if collection is None:
        collection = ProjectCompanySet(project_id=project_id, revision=0)
        db.add(collection)
        db.flush()
    claimed = db.connection().execute(
        update(ProjectCompanySet)
        .where(
            ProjectCompanySet.project_id == project_id,
            ProjectCompanySet.revision == expected_revision,
        )
        .values(revision=ProjectCompanySet.revision + 1)
    )
    if claimed.rowcount != 1:
        raise APIError(ErrorCode.PROJECT_COMPANY_REVISION_CONFLICT, 409)
    existing = list(
        db.scalars(
            select(ProjectCompany).where(
                ProjectCompany.project_id == project_id
            )
        )
    )
    for row in existing:
        if row.role_key not in submitted:
            db.delete(row)
        elif row.company_id != submitted[row.role_key]:
            row.company_id = submitted[row.role_key]
            row.updated_by = caller.id
    for role, company_id in items:
        if role not in current:
            db.add(
                ProjectCompany(
                    project_id=project_id,
                    role_key=role,
                    company_id=company_id,
                    created_by=caller.id,
                    updated_by=caller.id,
                )
            )
    db.flush()
    after = get_company_set(db, project_id)
    record_audit_event(
        db,
        "project.updated",
        entity_id=project_id,
        project_id=project_id,
        before={
            "companies": {k: str(v) for k, v in sorted(current.items())},
            "company_names": {
                row["role_key"]: row["company_name"] for row in before["items"]
            },
            "company_revision": expected_revision,
        },
        after={
            "companies": {k: str(v) for k, v in sorted(submitted.items())},
            "company_names": {
                row["role_key"]: row["company_name"] for row in after["items"]
            },
            "company_revision": after["revision"],
        },
    )
    return after
