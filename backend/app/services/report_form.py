"""R3：表單預填與樣板實際使用的可編輯欄位。"""

from datetime import datetime
from functools import lru_cache
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from app.db.clock import utc_now
from app.models import Project, Report, ReportTemplate, ReportTemplateVersion
from app.services.report_docx_template import build_mvp_template
from app.services.report_templates import (
    FIELD_CATALOG,
    REQUIRED_FIELDS,
    parse_template,
)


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


# 區段決定表單鍵的前綴，必須與樣板實際讀取的鍵一致：
# 「自主檢查表」的欄位由 ``form.`` 讀取，其餘表頭欄位由 ``header.`` 讀取。
_SECTION_PREFIX = {"自主檢查表": "form"}

# 流程只認這三個值；樣板用勾選框呈現。
WORKFLOW_CHOICES = ("施工前", "施工中", "施工完成")

# 內建樣板實際印出的欄位（報告日期印在頁首，不在樣板欄位標記內）。
_BUILTIN_PRINTED = {
    "project.name": "每頁頁首與自主檢查表",
    "project.business_number": "自主檢查表",
    "report.date": "頁首",
    "company.client": "報告抬頭",
    "project.location": "報告抬頭",
}


@lru_cache(maxsize=1)
def _builtin_paths() -> frozenset[str]:
    syntax = parse_template(
        build_mvp_template(),
        allowed_fields=frozenset(FIELD_CATALOG),
        required_fields=REQUIRED_FIELDS,
    )
    return frozenset(FIELD_CATALOG[item.name][1] for item in syntax.fields)


def editable_fields(db: Session, report: Report) -> list[dict]:
    """表單可改的欄位；每欄附「印在哪裡」，沒印的如實說明。

    鍵依欄位所屬區段決定前綴，才會被樣板讀到（審查必修 6）。
    """
    version = db.get(ReportTemplateVersion, report.template_version_id)
    fields = (version.mapping_json if version else {}).get("fields", [])
    mapped = {field.get("source_path") for field in fields}
    template = db.get(ReportTemplate, version.template_id) if version else None
    builtin = (
        bool(template and template.is_builtin) and mapped == _builtin_paths()
    )
    printed = dict(_BUILTIN_PRINTED)
    if "cover" in (report.optional_pages or []):
        printed["report.review_note"] = "送審面單"
    if "application" in (report.optional_pages or []):
        printed["report.application_date"] = "查驗申請單"
    # 這四項是已核可原型明列的專案文字，一律列出。
    shown = mapped | {
        "project.name",
        "project.business_number",
        "company.client",
        "project.location",
        "report.date",
    }
    if builtin:
        shown |= printed.keys()
    result = []
    for label, (section, path, editable, *_) in FIELD_CATALOG.items():
        if (
            not editable
            or path not in shown
            or path in {"report.document_number", "company.logo"}
        ):
            continue
        if path in printed and builtin:
            where = f"印在{printed[path]}"
        elif builtin:
            where = "目前的樣板不會印出這一欄"
        elif path in mapped:
            where = f"印在樣板的「{label}」欄"
        else:
            where = "目前的樣板不會印出這一欄"
        field: dict[str, object] = {
            "key": f"{_SECTION_PREFIX.get(section, 'header')}.{path}",
            "label": label,
            "where": where,
            "help": "",
        }
        if path == "report.workflow":
            field["choices"] = list(WORKFLOW_CHOICES)
            field["help"] = "施工前、施工中或施工完成擇一；不選就都不勾。"
        result.append(field)
    return result
