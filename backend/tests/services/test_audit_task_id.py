"""查驗單事件的索引鍵在新增稽核列時一併寫入（SHT 資料章）。"""

import uuid

from sqlalchemy import select

from app.models import AuditLog
from app.services.audit import record_audit_event


def test_audit_task_key_is_persisted_with_event(session, operator):
    """不使用事後 UPDATE，避免破壞稽核紀錄只增不改的規則。"""
    task_id = uuid.uuid4()
    row = record_audit_event(
        session,
        "user.admin_changed",
        entity_id=operator.id,
        before={"is_admin": False},
        after={"is_admin": True},
        task_id=task_id,
    )
    identity = row.id
    session.expire_all()
    stored = session.scalar(select(AuditLog).where(AuditLog.id == identity))
    assert stored is not None
    assert stored.task_id == task_id
