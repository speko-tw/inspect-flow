"""RPT-R09、R44：報告專屬公司預填、候選驗證與覆寫。"""

from uuid import UUID

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode, FieldErrorCode
from app.models import (
    Company,
    Project,
    ProjectCompany,
    ReportCompanyRoleMapping,
    User,
)
from app.models.company import (
    InvalidProfileFieldError,
    normalize_profile_field,
)
from app.services.project_companies import candidate_scope
from app.services.report_print_sources import (
    COMPANY_FIELDS,
    ROLE_KEYS,
    resolved_company_roles,
)


def prefill_roles(db: Session, report, actor: User) -> None:
    """只在建立時預填；已刪除公司由原關係保留，單純停用者跳過。"""
    project = db.get(Project, report.project_id)
    assert project is not None
    related = dict(
        db.execute(
            select(ProjectCompany.role_key, Company)
            .join(Company, Company.id == ProjectCompany.company_id)
            .where(ProjectCompany.project_id == report.project_id)
        ).all()
    )
    own = db.get(Company, actor.company_id) if actor.company_id else None
    for role in ROLE_KEYS:
        company = related.get(role)
        if (
            company is not None
            and not company.is_active
            and company.deleted_at is None
        ):
            company = None
        if (
            company is None
            and project.company_role == role
            and own is not None
            and own.is_active
            and own.deleted_at is None
        ):
            company = own
        db.add(
            ReportCompanyRoleMapping(
                report_id=report.id,
                role_key=role,
                company_id=company.id if company else None,
                field_overrides_json={},
                source_revision=company.updated_at.isoformat()
                if company
                else None,
                created_by=actor.id,
                updated_by=actor.id,
            )
        )
    db.flush()


def role_form_values(db: Session, report_id: UUID) -> list[dict]:
    """回傳原選擇、逐欄覆寫與當下解析值，表單不回寫公司主檔。"""
    overrides = {
        row.role_key: row.field_overrides_json
        for row in db.scalars(
            select(ReportCompanyRoleMapping).where(
                ReportCompanyRoleMapping.report_id == report_id,
                ReportCompanyRoleMapping.role_key.in_(ROLE_KEYS),
            )
        )
    }
    from app.models import Report

    report = db.get(Report, report_id)
    assert report is not None
    creator = db.get(User, report.created_by)
    project_roles = dict(
        db.execute(
            select(ProjectCompany.role_key, ProjectCompany.company_id).where(
                ProjectCompany.project_id == report.project_id
            )
        ).all()
    )
    output = []
    for row in resolved_company_roles(db, report_id):
        company_id = UUID(row["company_id"]) if row["company_id"] else None
        fields = overrides.get(row["role_key"], {})
        company = db.get(Company, company_id) if company_id else None
        source = "EMPTY"
        if fields:
            source = "MANUAL"
        elif company_id is not None:
            source = (
                "PROJECT"
                if project_roles.get(row["role_key"]) == company_id
                else "OWN_COMPANY"
                if creator and creator.company_id == company_id
                else "MANUAL"
            )
        output.append(
            {
                **row,
                "company_name": company.name if company else None,
                "source": source,
                "field_overrides": fields,
            }
        )
    return output


def _invalid(path):
    raise APIError(
        ErrorCode.REQUEST_VALIDATION_FAILED,
        422,
        fields=[
            {
                "path": path,
                "code": FieldErrorCode.INVALID.value,
            }
        ],
    )


def validate_roles(
    db: Session, report, actor: User, entries: list[dict]
) -> list[dict]:
    """整包取代只接受兩個通用角色；既有退場公司可保留但不可新選。"""
    current = {
        row.role_key: row.company_id
        for row in db.scalars(
            select(ReportCompanyRoleMapping).where(
                ReportCompanyRoleMapping.report_id == report.id
            )
        )
    }
    output = {}
    for index, entry in enumerate(entries):
        prefix = f"/company_roles/{index}"
        role = entry["role_key"]
        if role not in ROLE_KEYS or role in output:
            _invalid(prefix + "/role_key")
        company_id = entry.get("company_id")
        if company_id is not None:
            company_id = UUID(str(company_id))
            valid = db.scalar(
                select(Company.id).where(
                    Company.id == company_id,
                    *candidate_scope(report.project_id, actor),
                )
            )
            if valid is None and company_id != current.get(role):
                _invalid(prefix + "/company_id")
        overrides = {}
        for key, value in entry.get("field_overrides", {}).items():
            if key not in COMPANY_FIELDS:
                _invalid(prefix + "/field_overrides/" + key)
            try:
                if key == "logo_sha256":
                    if value is not None:
                        _invalid(prefix + "/field_overrides/" + key)
                    overrides[key] = None
                else:
                    overrides[key] = normalize_profile_field(
                        COMPANY_FIELDS[key], value
                    )
            except InvalidProfileFieldError:
                _invalid(prefix + "/field_overrides/" + key)
        output[role] = {
            "role_key": role,
            "company_id": company_id,
            "field_overrides": overrides,
        }
    return [
        output.get(
            role, {"role_key": role, "company_id": None, "field_overrides": {}}
        )
        for role in ROLE_KEYS
    ]


def replace_roles(
    db: Session, report, actor: User, entries: list[dict]
) -> None:
    """caller 已驗證整包與表單 CAS；同一交易只寫本報告映射。"""
    db.execute(
        delete(ReportCompanyRoleMapping).where(
            ReportCompanyRoleMapping.report_id == report.id,
            ReportCompanyRoleMapping.role_key.in_(ROLE_KEYS),
        )
    )
    for entry in entries:
        company_id = entry["company_id"]
        company = db.get(Company, company_id) if company_id else None
        db.add(
            ReportCompanyRoleMapping(
                report_id=report.id,
                role_key=entry["role_key"],
                company_id=company_id,
                field_overrides_json=entry["field_overrides"],
                source_revision=company.updated_at.isoformat()
                if company
                else None,
                created_by=actor.id,
                updated_by=actor.id,
            )
        )
    db.flush()


def logo_sources(db: Session, model: dict) -> dict[str, UUID]:
    """只為內建版面解析快照所選公司的 Logo 鍵，Storage 讀取留到交易外。"""
    if not model.get("template_version", {}).get("is_builtin"):
        return {}
    from app.services.report_docx import ReportRenderError

    result = {}
    for role in model.get("company_roles", []):
        digest = role.get("logo_sha256")
        if not digest:
            continue
        company_id = role.get("company_id")
        company = db.get(Company, UUID(company_id)) if company_id else None
        if (
            company is None
            or company.logo_digest != digest
            or company.logo_key is None
        ):
            raise ReportRenderError("PHOTO_UNAVAILABLE")
        result[digest] = company.logo_key
    return result


def read_company_logos(storage, sources: dict[str, UUID]) -> dict[str, bytes]:
    """以快照雜湊驗證 Logo；正式檔已嵌圖，無須建立 Evidence 假引用。"""
    from hashlib import sha256

    from app.services.report_docx import ReportRenderError

    result = {}
    for digest, key in sources.items():
        try:
            with storage.open(key) as stream:
                raw = stream.read()
            if sha256(raw).hexdigest() != digest:
                raise ValueError("digest mismatch")
        except (OSError, ValueError) as exc:
            raise ReportRenderError("PHOTO_UNAVAILABLE") from exc
        result[digest] = raw
    return result
