"""R3：表單預填與樣板實際使用的可編輯欄位。"""

from datetime import datetime
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from app.db.clock import utc_now
from app.models import Project, Report, ReportTemplateVersion
from app.services.report_templates import FIELD_CATALOG


def form_defaults(
    project: Project, items: list[dict], selected_ids: set[UUID]
) -> dict[str, str]:
    """分項、位置與日期只組成唯讀摘要，名稱以區間避免撞名。"""
    selected = [item for item in items if UUID(item["id"]) in selected_ids]
    zones = list(
        dict.fromkeys(item.get("zone_name") or "未分區" for item in selected)
    )
    dates = sorted(
        {
            datetime.fromisoformat(item["completed_at"])
            .astimezone(ZoneInfo("Asia/Taipei"))
            .date()
            .isoformat()
            for item in selected
            if item.get("completed_at")
        }
    )
    scope = (zones[0] if zones else project.name) + (
        f" 等 {len(zones)} 區" if len(zones) > 1 else ""
    )
    period = "～".join(dict.fromkeys([dates[0], dates[-1]])) if dates else ""
    return {
        "name": f"{scope} 自主檢查報告 {period}".strip()[:200],
        "header.project.name": project.name,
        "header.project.business_number": project.project_code or "",
        "header.company.client": project.client_name or "",
        "header.project.location": project.site_location or "",
        "header.report.date": utc_now()
        .astimezone(ZoneInfo("Asia/Taipei"))
        .date()
        .isoformat(),
    }


def editable_fields(db: Session, report: Report) -> list[dict]:
    """自訂樣板依 mapping 列欄位；內建樣板加註實際列印位置。"""
    version = db.get(ReportTemplateVersion, report.template_version_id)
    fields = (version.mapping_json if version else {}).get("fields", [])
    paths = {field.get("source_path") for field in fields}
    # 這四項是已核可原型明列的專案文字；未印出的欄位如實告知。
    paths.update(
        {
            "project.name",
            "project.business_number",
            "company.client",
            "project.location",
            "report.date",
        }
    )
    notes = {
        "project.name": "印在每頁頁首及自主檢查表內。",
        "project.business_number": "印在自主檢查表內。",
        "company.client": "目前內建樣板未印業主；自訂樣板可映射。",
        "project.location": "目前內建樣板未印工程地點；檢查位置依紀錄帶出。",
        "report.date": "印在頁首；未修改時採產製當天，與逐筆查核日期不同。",
    }
    return [
        {
            "key": f"header.{path}",
            "label": label,
            "help": notes.get(path, f"樣板欄位：{label}；只影響這份報告。"),
        }
        for label, (_, path, editable, *_) in FIELD_CATALOG.items()
        if editable
        and path in paths
        and path not in {"report.document_number", "company.logo"}
    ]
