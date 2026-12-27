"""T8 批次派出同時需要派出與指派的權限。"""

import pytest
from sqlalchemy import func, select

from app.api.errors import APIError
from app.api.v1.inspection_sheets_open import call_operation
from app.models import AuditLog, InspectionTask
from app.services import inspection_sheets_open as service
from app.services.planning_common import PlanningError
from tests.db.test_inspection_sheets_open import _ids, _open
from tests.db.test_sheets_open_core import setup_open as setup_open
from tests.services.conftest import engine as engine
from tests.services.conftest import migrated_url as migrated_url
from tests.services.conftest import operator as operator
from tests.services.conftest import session as session


@pytest.mark.parametrize(
    "denied", ["inspection_task.dispatch", "inspection_task.assign"]
)
def test_dispatch_requires_both_permissions_before_mutation(
    session, operator, setup_open, monkeypatch, denied
):
    """R24：兩碼各自拒絕皆403，整批狀態、指派、版本與稽核不變。"""
    opened = _open(session, setup_open, count=2)
    identities = _ids(opened)
    session.commit()
    before = session.scalar(select(func.count()).select_from(AuditLog))
    actual = service._require_permission
    checked = []

    def authorize(db, project, code):
        checked.append(code)
        if code == denied:
            raise PlanningError("authorization.forbidden")
        return actual(db, project, code)

    monkeypatch.setattr(service, "_require_permission", authorize)
    with pytest.raises(APIError) as raised:
        call_operation(
            session,
            service.dispatch_tasks,
            setup_open[0],
            identities,
            setup_open[2],
        )
    assert raised.value.status_code == 403
    assert raised.value.code == "permission.denied"
    assert checked == (
        ["inspection_task.dispatch"]
        if denied == "inspection_task.dispatch"
        else ["inspection_task.dispatch", "inspection_task.assign"]
    )
    session.expire_all()
    tasks = list(
        session.scalars(
            select(InspectionTask).where(InspectionTask.id.in_(identities))
        )
    )
    assert len(tasks) == 2
    assert all(
        row.status == "DRAFT"
        and row.assignee_id is None
        and row.row_version == 1
        for row in tasks
    )
    assert session.scalar(select(func.count()).select_from(AuditLog)) == before
