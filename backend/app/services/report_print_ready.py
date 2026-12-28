"""RPT-R46：資料庫內推導可列印資格，清單與概況不載入整系列實體。"""

from datetime import timedelta
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session, aliased

from app.models import Report, ReportEvent
from app.services.report_events import taipei_today


def print_ready_predicate():
    """只讀編號、事件種類、作廢鍵與日期；所有條件由同一次查詢看見。"""
    response = aliased(ReportEvent)
    mark = aliased(ReportEvent)
    paper = aliased(ReportEvent)
    response_report = aliased(Report)
    paper_report = aliased(Report)

    def active(event):
        void = aliased(ReportEvent)
        return (
            ~select(void.id)
            .where(void.void_of_event_id == event.id)
            .correlate(event)
            .exists()
        )

    latest_response = (
        select(response.kind)
        .join(response_report, response_report.id == response.report_id)
        .where(
            response_report.series_id == Report.series_id,
            response_report.letter_index == Report.letter_index,
            response.kind.in_(("OWNER_ACCEPTED", "OWNER_REJECTED")),
            active(response),
        )
        .order_by(
            response_report.revision.desc(),
            response.created_at.desc(),
            response.id.desc(),
        )
        .limit(1)
        .correlate(Report)
        .scalar_subquery()
    )
    returned = (
        select(paper.id)
        .join(paper_report, paper_report.id == paper.report_id)
        .where(
            paper_report.series_id == Report.series_id,
            paper_report.letter_index == Report.letter_index,
            paper.kind == "PAPER_RETURNED",
            active(paper),
        )
        .correlate(Report)
        .exists()
    )
    live_mark = (
        select(mark.id)
        .where(
            mark.report_id == Report.id,
            mark.kind == "PRINT_READY",
            mark.occurred_on >= taipei_today() - timedelta(days=14),
            active(mark),
        )
        .correlate(Report)
        .exists()
    )
    return (
        (Report.status == "ISSUED")
        & live_mark
        & ~returned
        & (latest_response == "OWNER_ACCEPTED")
    )


def count_print_ready(db: Session, project_id: UUID) -> int:
    """固定一個聚合查詢，回應不包含草稿、快照或事件內容。"""
    return (
        db.scalar(
            select(func.count(Report.id)).where(
                Report.project_id == project_id,
                print_ready_predicate(),
            )
        )
        or 0
    )
