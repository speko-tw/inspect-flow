"""#909：以固定快照提供核發核對摘要與歷史正式詳情。"""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    Report,
    ReportSnapshot,
    ReportTemplate,
    ReportTemplateVersion,
    User,
)
from app.services.operator import get_current_operator
from app.services.permissions import (
    EffectiveAccess,
    active_project_manager_ids,
)


def template_label(
    db: Session, report: Report, snapshot: ReportSnapshot | None
) -> dict:
    """報告使用的樣板名稱與版次；詳情與核發確認都以此為準。

    已核發，或預覽有效、等著核發的報告讀快照：正式檔記錄的就是那個名稱，
    樣板之後改名、換版或移除都不影響。還要重新產生的報告顯示下一次會用
    的名稱。v0.7.6 以前的快照沒有保存名稱，改用樣板目前的名稱。
    """
    version = db.get(ReportTemplateVersion, report.template_version_id)
    template = db.get(ReportTemplate, version.template_id) if version else None
    label = {
        "template_name": template.name if template else None,
        "template_version": version.version if version else None,
        "template_is_builtin": bool(template and template.is_builtin),
    }
    settled = report.status in {"ISSUED", "SUPERSEDED"} or (
        report.status == "PENDING_ISSUE" and not report.preview_stale
    )
    if settled and snapshot is not None:
        frozen = snapshot.data_snapshot_json.get("template_version") or {}
        for key, source in (
            ("template_name", "template_name"),
            ("template_version", "version"),
            ("template_is_builtin", "is_builtin"),
        ):
            if frozen.get(source) is not None:
                label[key] = frozen[source]
    from app.services.report_optional_pages import CUSTOM_TEMPLATE_HINT

    label["optional_pages_hint"] = (
        None if label["template_is_builtin"] else CUSTOM_TEMPLATE_HINT
    )
    return label


def review_metadata(
    db: Session,
    report: Report,
    snapshot: ReportSnapshot | None,
    access: EffectiveAccess,
) -> dict:
    """核對數量只計快照已收錄內容；不把未勾不符合算入提醒。"""
    items = snapshot.data_snapshot_json["inspection_items"] if snapshot else []
    points = [point for item in items for point in item["points"]]
    manager_ids = active_project_manager_ids(db, project_id=report.project_id)
    managers = (
        list(
            db.scalars(
                select(User)
                .where(User.id.in_(manager_ids))
                .order_by(User.name_zh)
            )
        )
        if manager_ids
        else []
    )
    can_read_history = access.is_admin or (
        "report.read_history" in access.project_permissions
    )
    builtin = get_current_operator(db).is_system
    can_manage_version = (
        access.is_admin or "report.issue" in access.project_permissions
    )
    return {
        # 查閱人員只看正式檔，不提供樣板資訊（RPT-R24）。
        **(template_label(db, report, snapshot) if can_read_history else {}),
        "can_issue": can_manage_version and not builtin,
        "can_revise": can_manage_version,
        "issue_requires_named_account": builtin,
        "can_read_history": can_read_history,
        "managers": [user.name_zh or user.username for user in managers],
        "review_counts": {
            "items": len(items),
            "points": len(points),
            "photos": sum(len(item["photos"]) for item in items),
            "open_defects": sum(
                (defect.get("latest_follow_up") or {}).get("state")
                != "IMPROVED"
                for point in points
                for defect in point.get("defects", [])
                if (point.get("result") or {}).get("outcome") == "FAIL"
            ),
            "nonconforming": sum(
                (point.get("result") or {}).get("outcome") == "FAIL"
                for point in points
            ),
        },
    }


def issued_detail(
    db: Session,
    report: Report,
    snapshot: ReportSnapshot | None,
    snapshot_report: dict | None,
    summary: dict,
    access: EffectiveAccess,
) -> dict:
    """RPT-R15：已核發詳情不讀目前查核來源或表單預設值。"""
    metadata = review_metadata(db, report, snapshot, access)
    base = f"/api/v1/projects/{report.project_id}/reports/{report.id}"
    counts = metadata["review_counts"]
    return {
        **summary,
        **metadata,
        "content": {"items": counts["items"], "photos": counts["photos"]},
        "company_roles": snapshot.data_snapshot_json.get("company_roles", [])
        if snapshot
        else [],
        "default_name": "",
        "name_proposal": None,
        "defaults": {},
        "text_fields": {},
        "form_revision": report.form_revision,
        "selections": [],
        "downloads": {"docx": None, "pdf": None},
        "issued_downloads": {
            ext: f"{base}/issued.{ext}" for ext in ("docx", "pdf")
        },
        "coverage": [],
        "preview_form": snapshot_report,
        "editable_fields": [],
        "generated_at": None,
        "preview_counts": None,
        "selection_issues": [],
        "snapshot_id": str(snapshot.id) if snapshot else None,
        "snapshot_sha256": snapshot.snapshot_sha256 if snapshot else None,
        "changes": [],
        "attempts": [],
    }


def series_working_states(db: Session, series_ids: list) -> dict:
    """同系列現行與工作版一次查全，避免分頁切開後遺漏並存狀態。"""
    if not series_ids:
        return {}
    rows = db.scalars(select(Report).where(Report.series_id.in_(series_ids)))
    result: dict = {}
    for row in rows:
        state = result.setdefault(
            str(row.series_id),
            {
                "current_revision_label": None,
                "has_working_revision": False,
            },
        )
        if row.status == "ISSUED":
            state["current_revision_label"] = row.revision_label
        if row.status in {"DRAFT", "PENDING_ISSUE", "GENERATING", "EXPIRED"}:
            state["has_working_revision"] = True
    return result
