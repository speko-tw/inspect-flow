"""位置與批次的原子性、引用及真實雙連線鎖（SHT-AC100～103）。"""

from concurrent.futures import ThreadPoolExecutor
from threading import Event
from uuid import UUID, uuid4

import pytest
from sqlalchemy import event, func, select
from sqlalchemy.orm import Session

from app.models import AuditLog, InspectionTask, ProjectZone
from app.services.inspection_planning_open import create_sheets
from app.services.inspection_sheets_open import delete_batch, save_batch
from app.services.planning_common import PlanningError
from app.services.project_zones import (
    ZoneError,
    create_project_zone,
    create_project_zones_bulk,
    delete_project_zone,
    ensure_whole_zone,
    update_project_zone,
)
from app.services.projects import create_project
from app.services.sheet_scope import viewer_for_project
from app.services.sheet_serialize import sheets_out
from tests.db.test_sheets_open_core import (
    _request,
)
from tests.db.test_sheets_open_core import (
    setup_open as setup_open,
)
from tests.services.conftest import (
    engine as engine,
)
from tests.services.conftest import (
    migrated_url as migrated_url,
)
from tests.services.conftest import (
    operator as operator,
)
from tests.services.conftest import (
    session as session,
)


def _zone(session, project):
    zone = create_project_zone(session, project_id=project, name="DEMO 1F")
    session.commit()
    return zone


def _open(session, project, source, zone, count=1, batch=None):
    request = _request(source)
    request["rows"][0]["locations"] = [{"zone_id": str(zone)}]
    if batch:
        request["rows"][0]["batch_id"] = str(batch)
    request["rows"] *= count
    return create_sheets(
        session, project_id=project, request=request, idempotency_key=uuid4()
    )[0]


def test_new_project_whole_is_unique_and_transactional(
    session,
    operator,
    setup_open,
    monkeypatch,
):
    """建專案同交易建立 WHOLE；重複 ensure 不新增或重複寫事件。"""
    _, _, manager = setup_open
    project = create_project(
        session,
        project_code="DEMO-NEW",
        name="示範專案",
        client_name="示範業主",
        site_location="示範工地",
        manager_user_id=manager,
    )
    whole = ensure_whole_zone(session, project.id)
    assert whole.name == "跨區／整棟" and whole.kind == "WHOLE"
    assert whole.is_active and whole.floor is None
    assert ensure_whole_zone(session, project.id).id == whole.id
    assert (
        session.scalar(
            select(func.count())
            .select_from(ProjectZone)
            .where(ProjectZone.project_id == project.id)
        )
        == 1
    )
    assert (
        session.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(
                AuditLog.entity_id == whole.id,
                AuditLog.event_type == "project_zone.created",
            )
        )
        == 1
    )
    identity = project.id
    session.rollback()
    assert (
        session.scalar(
            select(func.count())
            .select_from(ProjectZone)
            .where(ProjectZone.project_id == identity)
        )
        == 0
    )


def test_whole_protection(session, operator, setup_open):
    """內建位置的改名、停用與刪除即使無引用也一律拒絕。"""
    project, _, _ = setup_open
    whole = ensure_whole_zone(session, project)
    session.commit()
    for action in (
        lambda: update_project_zone(session, whole, name="DEMO"),
        lambda: update_project_zone(session, whole, is_active=False),
        lambda: delete_project_zone(session, whole),
    ):
        with pytest.raises(PlanningError, match="project_zone.protected"):
            action()
        session.rollback()
    assert whole.name == "跨區／整棟" and whole.is_active


def test_rename_ten_sheets_and_disable_restore(session, operator, setup_open):
    """十張單即時讀位置新名；停用只擋新單，恢復後又可開單。"""
    project, source, _ = setup_open
    zone = _zone(session, project)
    assert zone.floor is None
    response = _open(session, project, source, zone.id, count=10)
    ids = [UUID(row["sheet"]["id"]) for row in response["items"]]
    session.commit()
    update_project_zone(session, zone, name="DEMO 2F", floor="2F")
    session.commit()
    payloads = sheets_out(
        session,
        list(
            session.scalars(
                select(InspectionTask).where(InspectionTask.id.in_(ids))
            )
        ),
        viewer_for_project(session, project),
    )
    assert len(payloads) == 10
    assert all(row["zone"]["name"] == "DEMO 2F" for row in payloads)
    update_project_zone(session, zone, is_active=False)
    session.commit()
    with pytest.raises(PlanningError):
        _open(session, project, source, zone.id)
    session.rollback()
    assert (
        session.scalar(select(func.count()).select_from(InspectionTask)) == 10
    )
    assert all(
        row.status == "DRAFT"
        for row in session.scalars(select(InspectionTask))
    )
    with pytest.raises(ZoneError, match="project_zone.in_use") as caught:
        delete_project_zone(session, zone)
    assert caught.value.details == {"sheet_count": 10}
    update_project_zone(session, zone, is_active=True, floor=None)
    session.commit()
    assert _open(session, project, source, zone.id)["count"] == 1
    assert zone.floor is None
    events = session.scalars(
        select(AuditLog)
        .where(
            AuditLog.entity_id == zone.id,
            AuditLog.event_type == "project_zone.active_changed",
        )
        .order_by(AuditLog.created_at, AuditLog.id)
    ).all()
    assert [(e.before, e.after) for e in events] == [
        ({"is_active": True}, {"is_active": False}),
        ({"is_active": False}, {"is_active": True}),
    ]


def test_bulk_limits_duplicates_and_audit_failure(
    session,
    operator,
    setup_open,
    monkeypatch,
):
    """100成功、101拒絕；含既有／內建／批內重名與稽核失敗皆原子。"""
    project, _, _ = setup_open
    rows = [{"name": f"DEMO {i}"} for i in range(100)]
    created = create_project_zones_bulk(session, project_id=project, rows=rows)
    assert len(created) == 100
    session.commit()
    for invalid in (
        [{"name": f"NEXT {i}"} for i in range(101)],
        [{"name": "NEW"}, {"name": " demo 1 "}],
        [{"name": "NEW"}, {"name": "跨區／整棟"}],
        [{"name": "Straße"}, {"name": " STRASSE "}],
        [{"name": "NEW"}, {"name": " "}],
        [{"name": "NEW"}, {"name": "OTHER", "floor": "F" * 33}],
    ):
        with pytest.raises(PlanningError) as caught:
            create_project_zones_bulk(
                session, project_id=project, rows=invalid
            )
        assert caught.value.fields
        session.rollback()
        assert (
            session.scalar(select(func.count()).select_from(ProjectZone))
            == 100
        )
    from app.services import project_zones

    actual = project_zones.record_audit_event
    calls = []

    def fail_second(*args, **kwargs):
        calls.append(1)
        if len(calls) == 2:
            raise RuntimeError("DEMO audit failure")
        return actual(*args, **kwargs)

    monkeypatch.setattr(project_zones, "record_audit_event", fail_second)
    with pytest.raises(RuntimeError, match="DEMO audit failure"):
        create_project_zones_bulk(
            session, project_id=project, rows=[{"name": "A"}, {"name": "B"}]
        )
    assert session.scalar(select(func.count()).select_from(ProjectZone)) == 100
    assert (
        session.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(AuditLog.event_type == "project_zone.created")
        )
        == 100
    )


def test_batches_reference_rules_and_events(session, operator, setup_open):
    """批次大小寫重名拒絕，改名反映於單；有引用不得刪除。"""
    project, source, _ = setup_open
    zone = _zone(session, project)
    batch = save_batch(session, project, " DEMO ")
    session.commit()
    with pytest.raises(PlanningError, match="inspection_batch.name_conflict"):
        save_batch(session, project, " demo ")
    response = _open(session, project, source, zone.id, batch=batch["id"])
    identity = UUID(response["items"][0]["sheet"]["id"])
    save_batch(session, project, "DEMO next", batch_id=batch["id"])
    assert session.get(InspectionTask, identity).batch_id == batch["id"]
    assert (
        save_batch(session, project, "DEMO next", batch_id=batch["id"])["name"]
        == "DEMO next"
    )
    with pytest.raises(PlanningError, match="inspection_batch.in_use"):
        delete_batch(session, project, batch["id"])
    unused = save_batch(session, project, "UNUSED")
    delete_batch(session, project, unused["id"])
    session.commit()
    assert set(
        session.scalars(
            select(AuditLog.event_type).where(
                AuditLog.event_type.like("inspection_batch.%")
            )
        )
    ) == {
        "inspection_batch.created",
        "inspection_batch.updated",
        "inspection_batch.deleted",
    }


@pytest.mark.parametrize("change", ["rename", "deactivate", "delete"])
@pytest.mark.parametrize("first", ["zone", "opening"])
def test_zone_opening_concurrency(
    engine,
    session,
    operator,
    setup_open,
    change,
    first,
):
    """真實兩條連線分別先取得鎖；驗證另一方等待且提交後重讀最新狀態。"""
    project, source, _ = setup_open
    zone_id = _zone(session, project).id
    session.rollback()
    holding, attempted, release, finished = (Event() for _ in range(4))

    def mutation(db):
        zone = db.get(ProjectZone, zone_id)
        if change == "rename":
            update_project_zone(db, zone, name="DEMO changed")
        elif change == "deactivate":
            update_project_zone(db, zone, is_active=False)
        else:
            delete_project_zone(db, zone)

    def opening(db):
        return _open(db, project, source, zone_id)

    actions = {"zone": mutation, "opening": opening}

    def owner():
        with Session(engine) as db:
            result = actions[first](db)
            holding.set()
            assert release.wait(10)
            db.commit()
            return result

    def contender():
        assert holding.wait(10)
        with Session(engine) as db:
            connection = db.connection()

            def probe(conn, cursor, statement, parameters, context, many):
                if (
                    engine.dialect.name == "sqlite"
                    and statement.startswith("UPDATE projects")
                ) or ("project_zones" in statement and "FOR " in statement):
                    attempted.set()

            event.listen(connection, "before_cursor_execute", probe)
            try:
                result = actions["opening" if first == "zone" else "zone"](db)
                db.commit()
                return result
            except PlanningError as error:
                db.rollback()
                return error
            finally:
                finished.set()

    with ThreadPoolExecutor(max_workers=2) as pool:
        owner_future = pool.submit(owner)
        contender_future = pool.submit(contender)
        try:
            assert attempted.wait(10), (
                "contender never attempted the database lock"
            )
            assert not finished.wait(0.15), "contender bypassed the held lock"
        finally:
            release.set()
        owner_future.result(timeout=10)
        result = contender_future.result(timeout=10)
    count = session.scalar(select(func.count()).select_from(InspectionTask))
    if first == "zone" and change != "rename":
        assert isinstance(result, PlanningError)
        assert count == 0
    elif first == "opening" and change == "delete":
        assert isinstance(result, PlanningError)
        assert result.code == "project_zone.in_use"
        assert count == 1
    else:
        assert not isinstance(result, PlanningError)
        assert count == 1
    if change == "rename":
        task = session.scalar(select(InspectionTask))
        assert (
            sheets_out(
                session, [task], viewer_for_project(session, task.project_id)
            )[0]["zone"]["name"]
            == "DEMO changed"
        )


def test_issued_report_snapshot_survives_zone_rename(
    session, operator, setup_open
):
    """SHT-AC101：改名只影響即時位置，已核發報告與快照資料不變。"""
    from copy import deepcopy

    from app.db.clock import utc_now
    from app.models import (
        Report,
        ReportSeries,
        ReportSnapshot,
        ReportTemplate,
        ReportTemplateVersion,
    )
    from tests.report_snapshots import snapshot_payload

    project, source, _ = setup_open
    zone = _zone(session, project)
    _open(session, project, source, zone.id, count=10)
    audit = {"created_by": operator.id, "updated_by": operator.id}
    template = ReportTemplate(name="DEMO", **audit)
    series = ReportSeries(project_id=project, document_number="DEMO", **audit)
    session.add_all([template, series])
    session.flush()
    version = ReportTemplateVersion(
        template_id=template.id,
        version=1,
        docx_storage_key="DEMO/template.docx",
        mapping_json={},
        **audit,
    )
    session.add(version)
    session.flush()
    report = Report(
        project_id=project,
        series_id=series.id,
        revision=1,
        template_version_id=version.id,
        **audit,
    )
    session.add(report)
    session.flush()
    snapshot = ReportSnapshot(
        report_id=report.id,
        form_revision=1,
        source_revision_hash="a" * 64,
        snapshot_sha256="b" * 64,
        data_snapshot_json=snapshot_payload(zone={"name": zone.name}),
        **audit,
    )
    session.add(snapshot)
    session.flush()
    report.snapshot_id = snapshot.id
    report.status = "ISSUED"
    report.issued_by = operator.id
    report.issued_at = utc_now()
    report.issued_docx_storage_key = "DEMO/issued.docx"
    report.issued_pdf_storage_key = "DEMO/issued.pdf"
    report.issued_docx_sha256 = "c" * 64
    report.issued_pdf_sha256 = "d" * 64
    session.commit()
    before = deepcopy(snapshot.data_snapshot_json)
    report_before = {
        column.name: getattr(report, column.name)
        for column in report.__table__.columns
    }
    update_project_zone(session, zone, name="DEMO changed")
    session.commit()
    session.refresh(report)
    session.refresh(snapshot)
    assert snapshot.data_snapshot_json == before
    assert {
        column.name: getattr(report, column.name)
        for column in report.__table__.columns
    } == report_before


def test_update_noop_and_failure_preserve_values(
    session,
    operator,
    setup_open,
    monkeypatch,
):
    """沒有變動不記事件；狀態稽核失敗連同改名及樓層全部回滾。"""
    from app.services import project_zones

    project, _, _ = setup_open
    zone = _zone(session, project)
    before = session.scalar(select(func.count()).select_from(AuditLog))
    update_project_zone(session, zone, name=zone.name, is_active=True)
    assert session.scalar(select(func.count()).select_from(AuditLog)) == before
    session.commit()
    actual = project_zones.record_audit_event

    def fail_state(db, event_type, **kwargs):
        if event_type == "project_zone.active_changed":
            raise RuntimeError("DEMO state audit failure")
        return actual(db, event_type, **kwargs)

    monkeypatch.setattr(project_zones, "record_audit_event", fail_state)
    with pytest.raises(RuntimeError, match="DEMO state audit failure"):
        update_project_zone(
            session, zone, name="DEMO changed", floor="2F", is_active=False
        )
    session.refresh(zone)
    assert zone.name == "DEMO 1F" and zone.floor is None and zone.is_active
    assert session.scalar(select(func.count()).select_from(AuditLog)) == before


def test_parallel_bulk_keeps_one_atomic_creation(
    engine, session, operator, setup_open
):
    """兩次同名貼上競爭只有一整批成功，不留下另一批或半套稽核。"""
    from threading import Barrier

    project, _, _ = setup_open
    session.rollback()
    barrier = Barrier(2)

    def send():
        with Session(engine) as db:
            barrier.wait(timeout=10)
            try:
                zones = create_project_zones_bulk(
                    db,
                    project_id=project,
                    rows=[{"name": "DEMO A"}, {"name": "DEMO B"}],
                )
                db.commit()
                return len(zones)
            except PlanningError as error:
                db.rollback()
                return error

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(lambda _: send(), range(2)))
    assert outcomes.count(2) == 1
    rejected = next(
        value for value in outcomes if isinstance(value, PlanningError)
    )
    assert rejected.fields is not None
    assert {field["path"] for field in rejected.fields} == {
        "/rows/0/name",
        "/rows/1/name",
    }
    assert session.scalar(select(func.count()).select_from(ProjectZone)) == 2
    assert (
        session.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(AuditLog.event_type == "project_zone.created")
        )
        == 2
    )
