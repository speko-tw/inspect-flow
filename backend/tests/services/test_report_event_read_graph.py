"""報告事件讀取在新增更正的交錯下仍須能對回每個報告。"""

from unittest.mock import MagicMock
from uuid import uuid4

from sqlalchemy.orm import Session

from app.models import Report, ReportEvent
from app.services.report_events import series_rows


def test_series_read_contains_reports_for_every_observed_event():
    """模擬READ COMMITTED兩次讀取之間提交一份更正，不能產生孤兒事件。"""
    series_id = uuid4()
    first = Report(id=uuid4(), series_id=series_id, revision=1)
    later = Report(id=uuid4(), series_id=series_id, revision=2)
    reports = [first]
    events = [ReportEvent(id=uuid4(), report_id=first.id)]
    db = MagicMock(spec=Session)
    reads = []

    def observed(statement):
        entity = statement.column_descriptions[0]["entity"]
        reads.append(entity)
        if len(reads) == 2:
            # 新報告及其建立事件在同一交易提交，滿足真實外鍵不變式。
            reports.append(later)
            events.append(ReportEvent(id=uuid4(), report_id=later.id))
        assert entity in {Report, ReportEvent}
        return list(reports if entity is Report else events)

    db.scalars.side_effect = observed
    actual_reports, actual_events = series_rows(db, series_id)
    assert db.scalars.call_count == 2
    assert actual_events
    assert {event.report_id for event in actual_events} <= {
        report.id for report in actual_reports
    }
