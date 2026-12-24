"""RPT-R16：web／CLI 共用已核發照片引用守門。"""

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.models import Evidence, Report, ReportPhotoReference
from app.services.evidence_office import register_report_reference_checker


def is_issued_report_reference(db: Session, photo: Evidence) -> bool:
    """草稿不鎖照片；被取代版本仍須保留其來源。"""
    return bool(
        db.scalar(
            select(
                exists().where(
                    ReportPhotoReference.evidence_id == photo.id,
                    ReportPhotoReference.issued.is_(True),
                    ReportPhotoReference.report_id == Report.id,
                    Report.status.in_(["ISSUED", "SUPERSEDED"]),
                )
            )
        )
    )


def register_report_references() -> None:
    """同一註冊入口供 web 與獨立維運行程呼叫。"""
    register_report_reference_checker(is_issued_report_reference)
