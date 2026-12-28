"""單被報告收錄的判定：`in_report` 篩選、可出報告卡片與 `report_refs`。

收錄以現有報告的挑選資料為準：已勾選單上檢查項目的報告，狀態是草稿、
產出中、待核發或已核發（未取消、未被取代）。未核發的報告查閱人員推不
出來（SHT-R58），所以對他們而言只被草稿報告收錄的單仍是「還沒收進報告」。
"""

from sqlalchemy import update

from app.models import ProjectMember, Report, ReportSelection
from app.schemas import inspection_sheet as wire
from tests.api.test_report_records import _client
from tests.db.conftest import (
    create_root_user_with_company,
    make_system_admin,
)
from tests.services.test_report_selection import _world


def _setup(db_session):
    actor = create_root_user_with_company(db_session, "DEMO-LINK")
    make_system_admin(actor)
    world = _world(db_session, actor)
    db_session.commit()
    viewer = create_root_user_with_company(db_session, "DEMO-LINKV")
    db_session.add(
        ProjectMember(
            project_id=world["project"].id,
            user_id=viewer.id,
            created_by=viewer.id,
            updated_by=viewer.id,
            role="viewer",
        )
    )
    db_session.commit()
    return actor, viewer, world


def _list(client, world, **params):
    response = client.get(
        f"/api/v1/projects/{world['project'].id}/inspection-tasks",
        params=params,
    )
    assert response.status_code == 200, response.text
    wire.SheetPage.model_validate(response.json())
    return response.json()["items"]


def _select(db_session, actor, world, *, selected=True):
    db_session.add(
        ReportSelection(
            report_id=world["report"].id,
            source_record_id=world["task_item"].id,
            selection_type="inspection_item",
            selected=selected,
            display_order=0,
            created_by=actor.id,
            updated_by=actor.id,
        )
    )
    db_session.commit()


def _status(db_session, world, status):
    db_session.execute(
        update(Report)
        .where(Report.id == world["report"].id)
        .values(status=status)
    )
    db_session.commit()


def test_unselected_completed_sheet_is_reportable(db_session):
    actor, viewer, world = _setup(db_session)
    admin = _client(db_session, actor)
    _select(db_session, actor, world, selected=False)
    assert len(_list(admin, world, in_report="NONE")) == 1
    assert _list(admin, world, in_report="ANY") == []
    assert _list(admin, world)[0]["report_refs"] == []
    summary = admin.get(
        f"/api/v1/projects/{world['project'].id}/workflow-summary"
    ).json()
    assert summary["cards"]["reportable"] == 1


def test_selected_sheet_counts_as_reported_in_every_open_or_issued_state(
    db_session,
):
    actor, viewer, world = _setup(db_session)
    admin = _client(db_session, actor)
    _select(db_session, actor, world)
    for state in ("DRAFT", "GENERATING", "PENDING_ISSUE"):
        _status(db_session, world, state)
        assert _list(admin, world, in_report="NONE") == [], state
        rows = _list(admin, world, in_report="ANY")
        assert len(rows) == 1, state
        assert [ref["state"] for ref in rows[0]["report_refs"]] == [state]
        assert rows[0]["report_refs"][0]["number"]
        summary = admin.get(
            f"/api/v1/projects/{world['project'].id}/workflow-summary"
        ).json()
        assert summary["cards"]["reportable"] == 0, state


def test_cancelled_or_superseded_reports_do_not_count(db_session):
    actor, viewer, world = _setup(db_session)
    admin = _client(db_session, actor)
    _select(db_session, actor, world)
    _status(db_session, world, "CANCELLED")
    assert len(_list(admin, world, in_report="NONE")) == 1
    assert _list(admin, world, in_report="ANY") == []
    assert _list(admin, world)[0]["report_refs"] == []


def test_viewer_cannot_infer_a_draft_report(db_session):
    actor, viewer, world = _setup(db_session)
    admin = _client(db_session, actor)
    reader = _client(db_session, viewer)
    _select(db_session, actor, world)
    _status(db_session, world, "DRAFT")
    assert _list(admin, world, in_report="ANY")
    # 查閱人員：草稿報告不存在，單仍算「還沒收進報告」，也沒有 refs。
    assert len(_list(reader, world, in_report="NONE")) == 1
    assert _list(reader, world, in_report="ANY") == []
    assert _list(reader, world)[0]["report_refs"] == []
    summary = reader.get(
        f"/api/v1/projects/{world['project'].id}/workflow-summary"
    ).json()
    assert summary["cards"]["reportable"] == 1
