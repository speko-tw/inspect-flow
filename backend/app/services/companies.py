"""``Company`` create/update Service entry points (DOM-R14,
DOM-R32, DOM-R33, DOM-R48).

Every write to ``Company`` must go through :func:`create_company`/
:func:`update_company` so ``created_by``/``updated_by`` are always
filled from :func:`app.services.operator.get_current_operator` --
callers must not pass those two columns themselves.

Disabling a company (``is_active = False`` through
:func:`update_company`) has exactly one effect elsewhere in the
system: ``users.py``'s create and manual-update entry points refuse
to point a ``User`` at a disabled company (DOM-R32). This module
never touches any ``User`` row as a side effect of a ``Company``
update, matching DOM-R32's "停用公司不得改變旗下 User 的任何資料".
"""

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime

from sqlalchemy import MetaData, Table, func, inspect, select, update
from sqlalchemy.orm import Session

from app.models import (
    AuditLog,
    Company,
    CompanyContact,
    CompanyIdentifierReservation,
    InspectionTask,
    ProjectCompany,
    ProjectMember,
    Report,
    ReportCompanyRoleMapping,
    User,
)
from app.services import UNSET, _Unset
from app.services.operator import get_current_operator


class InvalidCompanyFieldError(ValueError):
    """A submitted Company field failed model validation."""


class CompanyDeletionError(ValueError):
    """公司尚不可刪除，或確認名稱不符。"""

    def __init__(self, message: str, *, field: str | None = None) -> None:
        self.field = field
        super().__init__(message)


class DeletedCompanyError(ValueError):
    """DOM-R93：拒絕修改已永久退場公司的主檔或子資源。"""


def ensure_company_not_deleted(company: Company) -> None:
    """所有公司寫入服務共用此檢查，避免重填退場資料。"""
    if company.deleted_at is not None:
        raise DeletedCompanyError("Company is retired (DOM-R93)")


def lock_company_for_mutation(session: Session, company: Company) -> None:
    """DOM-R93：先序列化公司列，再用最新退場狀態裁決寫入。"""
    result = session.connection().execute(
        update(Company)
        .where(Company.id == company.id)
        .values(
            updated_by=Company.updated_by,
            updated_at=Company.updated_at,
        )
    )
    if result.rowcount != 1:
        raise DeletedCompanyError("Company is no longer available (DOM-R93)")
    session.refresh(company)
    ensure_company_not_deleted(company)


class RetiredCompanyIdentifierConflictError(ValueError):
    """DOM-AC104：已退場公司的名稱或廠商代碼不可重用。"""

    def __init__(self, field: str) -> None:
        super().__init__(field)
        self.field = field


def ensure_retired_identifier_available(
    session: Session,
    *,
    field: str,
    value: str | None,
    exclude_company_id: uuid.UUID | None = None,
) -> None:
    """DOM-AC104：新主檔不得重用已退場識別值（忽略大小寫）。"""
    if value is None:
        return
    column = getattr(CompanyIdentifierReservation, field)
    query = select(CompanyIdentifierReservation.id).where(
        func.lower(column) == value.lower()
    )
    if exclude_company_id is not None:
        query = query.where(
            CompanyIdentifierReservation.company_id != exclude_company_id
        )
    if session.scalar(query) is not None:
        raise RetiredCompanyIdentifierConflictError(field)


def sync_company_identifier_reservation(
    session: Session,
    company: Company,
    *,
    retired_at: datetime | None = None,
) -> None:
    """DOM-AC104：在公司交易中同步唯一識別保留列，不釋放退場值。"""
    reservation = session.scalar(
        select(CompanyIdentifierReservation).where(
            CompanyIdentifierReservation.company_id == company.id
        )
    )
    if reservation is None:
        reservation = CompanyIdentifierReservation(
            company_id=company.id,
            name=company.name,
            vendor_code=company.vendor_code,
            retired_at=retired_at,
        )
        session.add(reservation)
        return
    reservation.name = company.name
    reservation.vendor_code = company.vendor_code
    if retired_at is not None:
        reservation.retired_at = retired_at


def _company_reference_count(session: Session, company_id: uuid.UUID) -> int:
    """掃描資料庫現存 FK；排除員工與待清除的聯絡窗口。"""
    connection = session.connection()
    inspector = inspect(connection)
    count = 0
    metadata = MetaData()
    tables: dict[str, Table] = {}
    for table_name in inspector.get_table_names():
        if table_name in {"users", "company_contacts"}:
            continue
        for foreign_key in inspector.get_foreign_keys(table_name):
            if foreign_key.get(
                "referred_table"
            ) != "companies" or "id" not in foreign_key.get(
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
                    .where(table.c[source_name] == company_id)
                )
                or 0
            )
    count += (
        session.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.entity_type == "company",
                AuditLog.entity_id == company_id,
            )
        )
        or 0
    )
    return int(count)


def company_delete_impact(session: Session, company: Company) -> dict:
    """提供可見的既有公司引用、指派與唯一 PM 摘要。"""
    users = list(
        session.scalars(select(User).where(User.company_id == company.id))
    )
    user_ids = [user.id for user in users]
    unfinished = 0
    sole_project_manager = False
    if user_ids:
        unfinished = (
            session.scalar(
                select(func.count(InspectionTask.id)).where(
                    InspectionTask.assignee_id.in_(user_ids),
                    InspectionTask.status.in_(("PENDING", "IN_PROGRESS")),
                )
            )
            or 0
        )
        from app.services.permissions import project_member_ids_with_permission

        project_ids = session.scalars(
            select(ProjectMember.project_id)
            .where(ProjectMember.user_id.in_(user_ids))
            .distinct()
        )
        for project_id in project_ids:
            managers = project_member_ids_with_permission(
                session,
                project_id=project_id,
                permission_code="project_member.manage",
                active_only=True,
            )
            if len(managers) == 1 and managers.issubset(user_ids):
                sole_project_manager = True
                break
    report_project_count = (
        session.scalar(
            select(func.count(func.distinct(Report.project_id)))
            .select_from(ReportCompanyRoleMapping)
            .join(Report, Report.id == ReportCompanyRoleMapping.report_id)
            .where(ReportCompanyRoleMapping.company_id == company.id)
        )
        or 0
    )
    return {
        "employee_count": len(users),
        "project_company_count": int(
            session.scalar(
                select(
                    func.count(func.distinct(ProjectCompany.project_id))
                ).where(ProjectCompany.company_id == company.id)
            )
            or 0
        ),
        "report_project_count": int(report_project_count),
        "unfinished_assignments": int(unfinished),
        "sole_project_manager": sole_project_manager,
        "reference_count": _company_reference_count(session, company.id),
    }


def delete_company(
    session: Session,
    company: Company,
    *,
    confirmed_name: str,
) -> str:
    """依 DOM-AC98～105 退場公司或移除零引用主檔，不 cascade 工程資料。"""
    lock_company_for_mutation(session, company)
    if company.is_active:
        raise CompanyDeletionError(
            "Company must be disabled first", field="is_active"
        )
    if confirmed_name != company.name:
        raise CompanyDeletionError(
            "Confirmation name does not match", field="confirmation_name"
        )
    employee_count = (
        session.scalar(
            select(func.count(User.id)).where(User.company_id == company.id)
        )
        or 0
    )
    if employee_count:
        raise CompanyDeletionError(
            "Company still has employees", field="company_id"
        )

    reference_count = _company_reference_count(session, company.id)
    company.has_ever_been_referenced |= reference_count > 0
    retired = company.has_ever_been_referenced
    now = datetime.now(UTC)
    operator = get_current_operator(session)
    contact_count = (
        session.scalar(
            select(func.count(CompanyContact.id)).where(
                CompanyContact.company_id == company.id
            )
        )
        or 0
    )
    session.query(CompanyContact).filter(
        CompanyContact.company_id == company.id
    ).delete(synchronize_session=False)
    before = {
        "name": company.name,
        "vendor_code": company.vendor_code,
        "branch": "retired" if retired else "physical",
        "deleted_at": now.isoformat(),
        "reference_count": reference_count,
        "contact_count": int(contact_count),
    }
    sync_company_identifier_reservation(session, company, retired_at=now)
    if retired:
        company.is_active = False
        company.deleted_at = now
        company.updated_by = operator.id
    else:
        session.delete(company)
    from app.services.audit import record_audit_event

    record_audit_event(
        session,
        "company.deleted",
        entity_id=company.id,
        before=before,
        after=None,
    )
    session.flush()
    return "retired" if retired else "physical"


def create_company(
    session: Session,
    *,
    name: str,
    is_active: bool = True,
) -> Company:
    """Add a ``Company`` (DOM-R16), filling ``created_by``/
    ``updated_by`` from the current operator (DOM-R14).
    """
    operator = get_current_operator(session)
    ensure_retired_identifier_available(
        session, field="name", value=name.strip()
    )
    try:
        company = Company(
            name=name,
            is_active=is_active,
            created_by=operator.id,
            updated_by=operator.id,
        )
    except ValueError as exc:
        raise InvalidCompanyFieldError from exc
    session.add(company)
    session.flush()
    session.add(
        CompanyIdentifierReservation(
            company_id=company.id,
            name=company.name,
            vendor_code=company.vendor_code,
            retired_at=None,
        )
    )
    session.flush()
    return company


def update_company(
    session: Session,
    company: Company,
    *,
    name: str | _Unset = UNSET,
    is_active: bool | _Unset = UNSET,
) -> Company:
    """Modify a ``Company`` (DOM-R16, DOM-R33's "停用公司" is this
    function's ``is_active=False``), filling ``updated_by`` from
    the current operator (DOM-R14). Only keyword arguments actually
    passed are changed -- see :data:`app.services.UNSET`.
    """
    lock_company_for_mutation(session, company)
    operator = get_current_operator(session)
    old_name = company.name
    old_active = company.is_active
    if name is not UNSET:
        ensure_retired_identifier_available(
            session,
            field="name",
            value=name.strip(),
            exclude_company_id=company.id,
        )
        try:
            company.name = name
        except ValueError as exc:
            raise InvalidCompanyFieldError from exc
    if is_active is not UNSET:
        company.is_active = is_active
    sync_company_identifier_reservation(session, company)
    if old_active != company.is_active:
        from app.services.audit import record_audit_event

        record_audit_event(
            session,
            "company.active_changed",
            entity_id=company.id,
            before={
                "is_active": old_active,
                "name": old_name,
                "vendor_code": company.vendor_code,
            },
            after={
                "is_active": company.is_active,
                "name": company.name,
                "vendor_code": company.vendor_code,
            },
        )
    company.updated_by = operator.id
    session.flush()
    return company


def list_active_users(
    session: Session, company_id: uuid.UUID
) -> Sequence[User]:
    """DOM-R33: the ``User`` rows currently active (``is_active =
    True``) in a ``Company``, so a caller about to disable it can
    display "這家公司還有 N 位啟用中的人員" (``N = len(result)``) and
    let the operator choose which of them to also disable. Users
    not returned here (already inactive) are left untouched either
    way.
    """
    return session.scalars(
        select(User).where(
            User.company_id == company_id, User.is_active.is_(True)
        )
    ).all()
