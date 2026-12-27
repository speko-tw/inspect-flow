"""T11FIX：缺失安全重送、欄位錯誤、說明同步與穩定順序。"""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth.dependencies import acting_as
from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.main import create_app
from app.models import (
    AuditLog,
    InspectionResult,
    ProjectInspectionPoint,
    Report,
    ReportSelection,
    ReportSeries,
    ReportSnapshot,
    ReportTemplate,
    ReportTemplateVersion,
    ResultDeficiency,
    TaskSnapshotPoint,
    User,
)
from app.services.result_corrections import correct_result
from app.services.result_deficiencies import create_deficiency
from app.services.result_deficiency_core import read_deficiencies
from tests.db.test_deficiency_history_access import (
    _deficiency,
)
from tests.db.test_deficiency_history_access import (
    engine as engine,
)
from tests.db.test_deficiency_history_access import (
    migrated_url as migrated_url,
)
from tests.db.test_deficiency_history_access import (
    operator as operator,
)
from tests.db.test_deficiency_history_access import (
    session as session,
)
from tests.db.test_deficiency_history_access import (
    setup_open as setup_open,
)


def test_manual_deficiency_http_retries_and_conflict(
    session, operator, setup_open
):
    """雙擊與逾時重送回同一筆；改內容拒絕且沒有多寫事件。"""
    _, task_id, original = _deficiency(session, operator, setup_open)
    token = create_session(session, operator)[1]
    session.commit()
    path = (
        f"/api/v1/inspection-tasks/{task_id}/results/"
        f"{original.source_point_id}/deficiencies"
    )
    body = {"description": "DEMO another place", "severity": "MINOR"}
    headers = {"Idempotency-Key": str(uuid4())}
    with TestClient(create_app(), base_url="https://testserver") as client:
        client.cookies.set(SESSION_COOKIE_NAME, token)
        missing = client.post(path, json=body)
        assert missing.status_code == 422
        first = client.post(path, json=body, headers=headers)
        assert first.status_code == 201, first.text
        for _ in range(2):
            retry = client.post(path, json=body, headers=headers)
            assert retry.status_code == 200, retry.text
            assert retry.headers["Idempotent-Replay"] == "true"
            assert retry.json() == first.json()
        conflict = client.post(
            path,
            json={**body, "description": "DEMO different"},
            headers=headers,
        )
        assert conflict.status_code == 409, conflict.text
        assert conflict.json()["error"]["code"] == (
            "deficiency.idempotency_conflict"
        )
    assert (
        session.scalar(select(func.count()).select_from(ResultDeficiency)) == 2
    )
    assert (
        session.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(
                AuditLog.event_type
                == "inspection_result.deficiency_registered"
            )
        )
        == 1
    )


def test_manual_deficiency_parallel_same_key_creates_once(
    session, engine, operator, setup_open
):
    """兩條真實連線同鍵重送，只新增一次且其中一方收到回放。"""
    _, task_id, original = _deficiency(session, operator, setup_open)
    point_id, user_id = original.source_point_id, operator.id
    session.commit()
    key = uuid4()
    barrier = Barrier(2)

    def submit(_):
        with Session(engine) as db:
            user = db.get(User, user_id)
            assert user is not None
            with acting_as(user):
                barrier.wait(timeout=10)
                response = create_deficiency(
                    db,
                    task_id,
                    point_id,
                    user,
                    {"description": "DEMO same request", "severity": "MINOR"},
                    key,
                )
                db.commit()
                return response

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(submit, range(2)))
    assert responses[0][0] == responses[1][0]
    assert sorted(replay for _, replay in responses) == [False, True]
    assert (
        session.scalar(select(func.count()).select_from(ResultDeficiency)) == 2
    )


@pytest.mark.parametrize(
    ("body", "path", "code"),
    [
        (
            {"state": "IMPROVED", "note": "DEMO"},
            "/photo_ids",
            "field.required",
        ),
        (
            {"state": "IMPROVING", "note": "DEMO", "method": "REPAIR"},
            "/method",
            "field.invalid",
        ),
    ],
)
def test_follow_up_field_errors(
    session, operator, setup_open, body, path, code
):
    """CMV-AC18：真 API 回應能定位缺少照片與非法處置方式。"""
    _, task_id, original = _deficiency(session, operator, setup_open)
    token = create_session(session, operator)[1]
    session.commit()
    with TestClient(create_app(), base_url="https://testserver") as client:
        client.cookies.set(SESSION_COOKIE_NAME, token)
        response = client.post(
            f"/api/v1/inspection-tasks/{task_id}/deficiencies/"
            f"{original.id}/follow-ups",
            json=body,
            headers={"Idempotency-Key": str(uuid4())},
        )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["fields"] == [{"path": path, "code": code}]


def _select_report(db, project_id, result_id, operator_id, *, snapshot=False):
    audit = {"created_by": operator_id, "updated_by": operator_id}
    series = ReportSeries(
        project_id=project_id, document_number="DEMO", **audit
    )
    template = ReportTemplate(name="DEMO", **audit)
    db.add_all([series, template])
    db.flush()
    version = ReportTemplateVersion(
        template_id=template.id,
        version=1,
        docx_storage_key="DEMO/template.docx",
        mapping_json={},
        **audit,
    )
    db.add(version)
    db.flush()
    report = Report(
        project_id=project_id,
        series_id=series.id,
        revision=1,
        template_version_id=version.id,
        **audit,
    )
    db.add(report)
    db.flush()
    if snapshot:
        from tests.report_snapshots import snapshot_payload

        db.add(
            ReportSnapshot(
                report_id=report.id,
                form_revision=1,
                source_revision_hash="a" * 64,
                snapshot_sha256="b" * 64,
                data_snapshot_json=snapshot_payload(
                    inspection_items=[
                        {
                            "points": [{"result": {"id": str(result_id)}}],
                        }
                    ]
                ),
                **audit,
            )
        )
    else:
        db.add(
            ReportSelection(
                report_id=report.id,
                source_record_id=result_id,
                selection_type="result",
                selected=True,
                display_order=0,
                **audit,
            )
        )
    db.flush()


@pytest.mark.parametrize("kind", ["untouched", "edited", "report", "snapshot"])
def test_correct_comment_syncs_only_untouched_auto_deficiency(
    session, operator, setup_open, kind
):
    """更正結果與缺失在同一交易；人工說明與報告已收錄內容受保護。"""
    project_id, task_id, deficiency = _deficiency(
        session, operator, setup_open
    )
    result = session.get(InspectionResult, deficiency.result_id)
    previous = result.comment
    deficiency.description = "DEMO edited" if kind == "edited" else previous
    if kind in {"report", "snapshot"}:
        _select_report(
            session,
            project_id,
            result.id,
            operator.id,
            snapshot=kind == "snapshot",
        )
    session.commit()
    correct_result(
        session,
        task_id,
        deficiency.source_point_id,
        operator,
        {
            "expected_revision": 1,
            "comment": "DEMO corrected",
            "reason": "DEMO",
        },
    )
    session.commit()
    session.expire_all()
    assert session.get(InspectionResult, result.id).comment == "DEMO corrected"
    expected = (
        "DEMO corrected"
        if kind == "untouched"
        else ("DEMO edited" if kind == "edited" else previous)
    )
    assert session.get(ResultDeficiency, deficiency.id).description == expected
    event = session.scalars(
        select(AuditLog).where(
            AuditLog.event_type == "inspection_task.corrected"
        )
    ).one()
    key = f"deficiency:{deficiency.id}:description"
    assert (key in event.after["values"]) is (kind == "untouched")


def test_deficiencies_follow_snapshot_point_sequence(
    session, operator, setup_open
):
    """項次 UUID 刻意逆序，清單仍依項次順序，再依同項的序號排序。"""
    project_id, task_id, first = _deficiency(session, operator, setup_open)
    result = session.get(InspectionResult, first.result_id)
    snapshot_point = session.scalars(
        select(TaskSnapshotPoint).where(
            TaskSnapshotPoint.source_point_id == first.source_point_id
        )
    ).one()
    source = ProjectInspectionPoint(
        id=UUID(int=1),
        project_inspection_item_id=setup_open[1],
        sequence=2,
        title="DEMO second",
        instruction="DEMO",
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(source)
    session.flush()
    session.add(
        TaskSnapshotPoint(
            snapshot_id=snapshot_point.snapshot_id,
            source_point_id=source.id,
            sequence=2,
            title="DEMO second",
            instruction="DEMO",
            created_by=operator.id,
            updated_by=operator.id,
        )
    )
    second_result = InspectionResult(
        project_id=project_id,
        task_id=task_id,
        task_inspection_item_id=result.task_inspection_item_id,
        source_point_id=source.id,
        snapshot_revision=1,
        outcome="FAIL",
        severity="MINOR",
        comment="DEMO",
        filled_by_snapshot={},
        judged_by_snapshot={},
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(second_result)
    session.flush()
    session.add(
        ResultDeficiency(
            project_id=project_id,
            task_id=task_id,
            result_id=second_result.id,
            source_point_id=source.id,
            seq=1,
            description="DEMO second",
            severity="MINOR",
            origin="AUTO",
            created_by_snapshot={},
            created_by=operator.id,
            updated_by=operator.id,
        )
    )
    create_deficiency(
        session,
        task_id,
        first.source_point_id,
        operator,
        {"description": "DEMO another", "severity": "MINOR"},
        uuid4(),
    )
    session.commit()
    rows = read_deficiencies(session, task_id, operator)["items"]
    assert [(r["point_id"], r["seq"]) for r in rows] == [
        (str(first.source_point_id), 1),
        (str(first.source_point_id), 2),
        (str(source.id), 1),
    ]


def test_comment_and_auto_description_rollback_together(
    session, operator, setup_open, monkeypatch
):
    """稽核失敗時，結果與自動缺失說明必須同時回滾。"""
    from app.services import result_corrections as corrections

    _, task_id, deficiency = _deficiency(session, operator, setup_open)
    result = session.get(InspectionResult, deficiency.result_id)
    previous = result.comment
    deficiency.description = previous
    session.commit()

    def fail(*args, **kwargs):
        raise RuntimeError("DEMO audit failure")

    monkeypatch.setattr(corrections, "record_audit_event", fail)
    with pytest.raises(RuntimeError), session.begin_nested():
        correct_result(
            session,
            task_id,
            deficiency.source_point_id,
            operator,
            {
                "expected_revision": 1,
                "comment": "DEMO corrected",
                "reason": "DEMO",
            },
        )
    session.expire_all()
    assert session.get(InspectionResult, result.id).comment == previous
    assert session.get(ResultDeficiency, deficiency.id).description == previous
