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


def photo_report_references(
    db: Session, photo_ids: list, *, include_history: bool = True
) -> dict:
    """#909：批次列出鎖住照片的正式報告，供刪除與替換處就地說明。"""
    from app.models import ReportSeries

    if not photo_ids:
        return {}
    rows = db.execute(
        select(ReportPhotoReference.evidence_id, Report, ReportSeries)
        .join(Report, Report.id == ReportPhotoReference.report_id)
        .join(ReportSeries, ReportSeries.id == Report.series_id)
        .where(
            ReportPhotoReference.evidence_id.in_(photo_ids),
            ReportPhotoReference.issued.is_(True),
            Report.status.in_(
                ["ISSUED", "SUPERSEDED"] if include_history else ["ISSUED"]
            ),
        )
        .order_by(Report.revision.desc(), Report.id)
    )
    result: dict = {}
    for photo_id, report, series in rows:
        result.setdefault(photo_id, []).append(
            {
                "report_id": str(report.id),
                "document_number": series.document_number,
                "revision_label": report.revision_label,
                "letter": report.revision_label,
            }
        )
    return result
