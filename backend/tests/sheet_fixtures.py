"""永久服務測試的最小查驗單列，業務快照由開單服務測試負責。"""

from uuid import uuid4

from app.db.clock import utc_now
from app.models import InspectionTask


def make_sheet_task(**fields) -> InspectionTask:
    """補新單必填事實；不建立來源、關聯或隱藏計畫。"""
    fields.setdefault("inspection_type", "TEST")
    fields.setdefault("system_name", "DEMO 系統")
    fields.setdefault("creation_group_id", uuid4())
    if fields.get("status") == "CANCELLED":
        fields.setdefault("cancelled_by", fields["updated_by"])
        fields.setdefault("cancelled_at", utc_now())
    return InspectionTask(**fields)
