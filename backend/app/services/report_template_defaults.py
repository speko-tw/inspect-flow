"""RPT-R37：單筆與批次共用專案預設樣板的退回政策。"""

from sqlalchemy.orm import Session

from app.models import Project, ReportTemplateVersion
from app.services.report_state import lock_template_row


def default_template_version(db: Session, project: Project):
    """預設失效時回傳空版本與提示，由 caller 選系統最新內建版面。"""
    if project.default_report_template_id is None:
        return None, []
    template = lock_template_row(
        db, project.default_report_template_id, shared=True
    )
    version = (
        db.get(ReportTemplateVersion, template.active_version_id)
        if (template is not None and template.active_version_id is not None)
        else None
    )
    if version is not None and version.removed_at is None:
        return version.id, []
    return None, [
        {
            "code": "default_template_unavailable",
            "message": "專案預設樣板已無法使用，改用系統最新內建版面。",
        }
    ]
