"""RPT-R39、R44：列印來源的固定投影，不把維護用欄位帶入快照。"""

from collections import defaultdict
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    Company,
    DeficiencyFollowUp,
    ProjectCompany,
    ReportCompanyRoleMapping,
    ResultDeficiency,
)

ROLE_KEYS = ("contractor", "supervisor")
COMPANY_FIELDS = {
    "name": "report_name",
    "english_name": "report_name_en",
    "tax_id": "tax_id",
    "address": "address",
    "phone": "phone",
    "fax": "fax",
    "email": "email",
    "website": "website",
    "logo_sha256": "logo_digest",
}


def sheet_values(task, checklist_name, zone_name, zone_floor) -> dict:
    """RPT-R08：依類型保存表頭，進貨數量等不列印欄位不進雜湊。"""
    sheet = {
        "name": task.name,
        "checklist_name": checklist_name,
        "inspection_type": task.inspection_type,
        "phase": task.phase,
        "inspection_date": (
            task.inspection_date.isoformat() if task.inspection_date else None
        ),
        "location": {
            "text": task.location_text,
            "zone_name": zone_name,
            "floor": zone_floor,
        },
    }
    if task.inspection_type == "INTAKE":
        sheet["intake"] = {
            "arrival_date": (
                task.arrival_date.isoformat() if task.arrival_date else None
            ),
            "delivery_no": task.delivery_no,
        }
    if task.inspection_type == "TEST":
        sheet["test"] = {
            "medium": task.medium,
            "test_pressure": task.test_pressure,
        }
    return sheet


def defect_values(db: Session, result_ids: list[UUID]) -> dict:
    """只取每處缺失最新登記；照片張數取登記當時回應，不讀未登記上傳。"""
    if not result_ids:
        return {}
    defects = db.scalars(
        select(ResultDeficiency)
        .where(ResultDeficiency.result_id.in_(result_ids))
        .order_by(ResultDeficiency.seq, ResultDeficiency.id)
    ).all()
    records = (
        db.scalars(
            select(DeficiencyFollowUp)
            .where(
                DeficiencyFollowUp.deficiency_id.in_(
                    [row.id for row in defects]
                )
            )
            .order_by(DeficiencyFollowUp.created_at, DeficiencyFollowUp.id)
        ).all()
        if defects
        else []
    )
    latest = {row.deficiency_id: row for row in records}
    result = defaultdict(list)
    for defect in defects:
        record = latest.get(defect.id)
        result[defect.result_id].append(
            {
                "id": str(defect.id),
                "seq": defect.seq,
                "place_note": defect.place_note,
                "description": defect.description,
                "severity": defect.severity,
                "latest_follow_up": {
                    "id": str(record.id),
                    "state": record.state,
                    "method": record.method,
                    "note": record.note,
                    "created_at": record.created_at.isoformat(),
                    "created_by_name": record.created_by_snapshot.get(
                        "name_zh"
                    ),
                    "photo_count": len(
                        (record.response or {}).get("photos", [])
                    ),
                }
                if record
                else None,
            }
        )
    return dict(result)


def _resolved(mappings, companies) -> list[dict]:
    """已批次載入的角色套用逐欄覆寫。"""
    result = []
    for role in ROLE_KEYS:
        mapping = mappings.get(role)
        company = companies.get(mapping.company_id) if mapping else None
        values = {
            key: getattr(company, attr) if company else None
            for key, attr in COMPANY_FIELDS.items()
        }
        if company and not values["name"]:
            values["name"] = company.name
        if mapping:
            values.update(
                {
                    key: value
                    for key, value in (
                        mapping.field_overrides_json or {}
                    ).items()
                    if key in COMPANY_FIELDS
                }
            )
        result.append(
            {
                "role_key": role,
                "company_id": str(mapping.company_id)
                if mapping and mapping.company_id
                else None,
                **values,
            }
        )
    return result


def company_hash_values_many(
    db: Session, project_id: UUID, report_ids: list[UUID]
) -> dict[UUID, list[dict]]:
    """RPT-R44：批次比較當下公司與專案角色，不信任舊 source_revision。"""
    mappings = list(
        db.scalars(
            select(ReportCompanyRoleMapping).where(
                ReportCompanyRoleMapping.report_id.in_(report_ids),
                ReportCompanyRoleMapping.role_key.in_(ROLE_KEYS),
            )
        )
    )
    ids = {row.company_id for row in mappings if row.company_id}
    companies = (
        {
            row.id: row
            for row in db.scalars(select(Company).where(Company.id.in_(ids)))
        }
        if ids
        else {}
    )
    project_roles = {
        row.role_key: str(row.company_id)
        for row in db.scalars(
            select(ProjectCompany).where(
                ProjectCompany.project_id == project_id,
                ProjectCompany.role_key.in_(ROLE_KEYS),
            )
        )
    }
    by_report = defaultdict(dict)
    for row in mappings:
        by_report[row.report_id][row.role_key] = row
    return {
        report_id: [
            {**row, "project_company_id": project_roles.get(row["role_key"])}
            for row in _resolved(by_report[report_id], companies)
        ]
        for report_id in report_ids
    }


def company_hash_values(db: Session, project_id: UUID, report_id: UUID):
    """單份與清單共用解析，避免不同入口對同來源算出不同雜湊。"""
    return company_hash_values_many(db, project_id, [report_id])[report_id]


def resolved_company_roles(db: Session, report_id: UUID) -> list[dict]:
    """快照只存解析後欄值，專案的當下關係僅用於來源雜湊。"""
    from app.models import Report

    report = db.get(Report, report_id)
    assert report is not None
    return [
        {
            key: value
            for key, value in row.items()
            if key != "project_company_id"
        }
        for row in company_hash_values(db, report.project_id, report_id)
    ]
