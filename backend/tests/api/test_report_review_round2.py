"""R4 第二輪：新增項次、改善照片與產製鎖序的回歸驗收。"""

from hashlib import sha256
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.models import (
    Evidence,
    InspectionResult,
    ReportPhotoReference,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
)
from app.services import report_generation as generation
from app.services import report_issuance as issuance
from tests.api.result_payloads import not_applicable_result
from tests.api.test_completion_validation import _complete
from tests.api.test_evidence_mutations import _source_points
from tests.api.test_evidence_upload import _jpeg, _upload
from tests.api.test_report_issuance import _issue
from tests.api.test_report_issuance import pending as pending
from tests.api.test_report_source_drift import _docx_facts
from tests.api.test_result_follow_ups import _completed_defects, _url
from tests.api.test_results_write import _put, _result_world


def _change(world, *, reinspect=True, **changes):
    """報告回歸也沿T12FIX3先預覽、帶內容版本及明示套用的正式流程。"""
    base = f"/api/v1/projects/{world['project'].id}/inspection-items"
    current = world["admin"].get(base, params={"include": "points"})
    assert current.status_code == 200, current.text
    item = next(
        row
        for row in current.json()["items"]
        if row["id"] == str(world["item"].id)
    )
    patch = {"content_version": item["content_version"], **changes}
    preview = world["admin"].post(
        f"{base}/{world['item'].id}:preview-change", json=patch
    )
    assert preview.status_code == 200, preview.text
    data = preview.json()
    patch["apply_to_open_sheets"] = bool(data["open_sheets"])
    patch["preview_token"] = data["preview_token"]
    if data["open_sheets"]:
        patch["reinspect"] = reinspect
    return world["admin"].patch(f"{base}/{world['item'].id}", json=patch)


def _points(world, db):
    snapshot = db.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id
            == world["task_item"].id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    return db.scalars(
        select(TaskSnapshotPoint)
        .where(TaskSnapshotPoint.snapshot_id == snapshot.id)
        .order_by(TaskSnapshotPoint.sequence)
    ).all()


def _generate(world, db):
    """透過公開 API 勾選當下所有一般來源，建立預覽。"""
    rows = [("inspection_item", world["task_item"].id)]
    rows.extend(("inspection_point", p.id) for p in _points(world, db))
    rows.extend(
        ("result", r.id)
        for r in db.scalars(
            select(InspectionResult).where(
                InspectionResult.task_inspection_item_id
                == world["task_item"].id,
                InspectionResult.voided_at.is_(None),
            )
        )
    )
    rows.extend(
        ("evidence", p.id)
        for p in db.scalars(
            select(Evidence).where(
                Evidence.task_inspection_item_id == world["task_item"].id,
                Evidence.result_id.is_(None),
                Evidence.voided_at.is_(None),
            )
        )
    )
    response = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={
            "selections": [
                {
                    "selection_type": kind,
                    "source_record_id": str(identifier),
                    "selected": True,
                }
                for kind, identifier in rows
            ]
        },
    )
    assert response.status_code == 201, response.text
    return (
        f"/api/v1/projects/{world['project'].id}/reports/"
        + response.json()["report_id"]
    )


def _pdf(monkeypatch):
    """僅替代外部轉檔器，保留真實 renderer、Storage 與 API。"""

    def convert(*args, **kwargs):
        return b"%PDF-1.7\nDEMO\n%%EOF"

    monkeypatch.setattr(generation, "convert_docx_to_pdf", convert)
    monkeypatch.setattr(issuance, "convert_docx_to_pdf", convert)


@pytest.mark.parametrize("timing", ["after", "before", "draft"])
def test_new_reinspection_point_requires_confirmation(
    db_session, make_client, monkeypatch, tmp_path, timing
):
    """RPT-R12：出新版不得重設基準並靜默漏掉重查新增的不符合項次。"""
    _pdf(monkeypatch)
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    world = _result_world(db_session, make_client)
    for point in world["points"]:
        response = _put(
            world,
            not_applicable_result("無法量測"),
            point_id=point.source_point_id,
        )
        assert response.status_code == 201, response.text
    assert _complete(world).status_code == 200
    base = _generate(world, db_session)
    if timing != "draft":
        assert _issue(world["admin"], base).status_code == 200
    if timing == "before":
        revised = world["admin"].post(
            base + ":revise", json={"previous_sent": False}
        )
        assert revised.status_code == 201, revised.text
        base = base.rsplit("/", 1)[0] + "/" + revised.json()["report_id"]
    points = _source_points(world)
    points.append(
        {
            "id": None,
            "sequence": 4,
            "title": "新增待改善項次",
            "evidence_requirements": [{"min_count": 1}],
            "instruction": "檢查",
            "measurement_fields": [],
        }
    )
    changed = _change(world, inspection_points=points)
    assert changed.status_code == 200, changed.text
    # SHT-R48：正式修改已完成單的來源，不能自動重開或改寫其快照。
    from app.models import InspectionTask

    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    assert task.status == "COMPLETED"
    assert len(_points(world, db_session)) == 3
    # RPT-R12 仍須防禦來源重新進行後新增內容；fixture 明示來源狀態，
    # 不把已撤回的自動重開當作標準修改 API 的行為。
    with db_session.no_autoflush:
        task.status = "IN_PROGRESS"
        task.completed_at = None
        task.completed_by = None
        task.completed_by_snapshot = None
        task.inspection_date = None
    db_session.commit()
    points = _source_points(world)
    changed = _change(world, title="DEMO 重填來源", inspection_points=points)
    assert changed.status_code == 200, changed.text
    db_session.expire_all()
    fresh = _points(world, db_session)
    assert len(fresh) == 4
    for point in fresh:
        body = (
            {"outcome": "FAIL", "severity": "MINOR", "comment": "待改善"}
            if point.title == "新增待改善項次"
            else not_applicable_result("無法量測")
        )
        response = _put(world, body, point_id=point.source_point_id)
        assert response.status_code == 201, response.text
    uploaded = _upload(
        world,
        world["task_id"],
        world["task_item"].id,
        [fresh[-1].source_point_id],
        _jpeg(),
        uuid4(),
    )
    assert uploaded.status_code == 201, uploaded.text
    completed = _complete(world)
    assert completed.status_code == 200, completed.text
    if timing == "after":
        revised = world["admin"].post(
            base + ":revise", json={"previous_sent": False}
        )
        assert revised.status_code == 201, revised.text
        base = base.rsplit("/", 1)[0] + "/" + revised.json()["report_id"]
    response = world["admin"].post(base + ":generate")
    assert response.status_code == 409, response.text
    assert response.json()["error"]["code"] == "report.selection_outdated"
    assert any(
        "新增" in detail for detail in response.json()["error"]["details"]
    )


def test_follow_up_photo_is_outside_report_sources(
    db_session, make_client, monkeypatch, tmp_path
):
    """RPT-R03：改善照片排除於挑選、計數、內容、引用與過期計算。"""
    _pdf(monkeypatch)
    world = _result_world(db_session, make_client)
    _, normal_id = _completed_defects(world, db_session, monkeypatch, tmp_path)
    client = world["admin"]
    base = _generate(world, db_session)
    before = client.get(base).json()
    image = _jpeg()
    uploaded = client.post(
        _url(world, world["points"][0].source_point_id, "follow-up-photos"),
        headers={"Idempotency-Key": str(uuid4())},
        data={
            "sha256": sha256(image).hexdigest(),
            "capture_source": "library",
        },
        files={"file": ("follow-up.jpg", image, "image/jpeg")},
    )
    assert uploaded.status_code == 201, uploaded.text
    follow_id = uploaded.json()["id"]
    after = client.get(base).json()
    assert after["preview_stale"] is False
    assert after["preview_counts"] == before["preview_counts"]
    for path in (
        f"/api/v1/projects/{world['project'].id}/report-preview/sources",
    ):
        sources = client.get(path)
        assert sources.status_code == 200, sources.text
        assert normal_id in sources.text
        assert follow_id not in sources.text
    issued = _issue(client, base)
    assert issued.status_code == 200, issued.text
    facts = _docx_facts(client.get(base + "/issued.docx").content)
    assert facts["images"] == 1
    references = db_session.scalars(
        select(ReportPhotoReference.evidence_id).where(
            ReportPhotoReference.report_id == UUID(base.rsplit("/", 1)[1])
        )
    ).all()
    assert references == [UUID(normal_id)]
    # 正向對照：一般查驗照片的內業版本異動仍使新草稿過期。
    revised = client.post(base + ":revise", json={"previous_sent": False})
    assert revised.status_code == 201, revised.text
    next_base = base.rsplit("/", 1)[0] + "/" + revised.json()["report_id"]
    assert client.post(next_base + ":generate").status_code == 200
    changed = client.put(
        f"/api/v1/inspection-tasks/{world['task_id']}/photos/"
        f"{normal_id}/office-version",
        json={"brightness": 50},
    )
    assert changed.status_code == 200, changed.text
    assert client.get(next_base).json()["preview_stale"] is True


def test_generation_completion_locks_report_before_sources(
    pending, monkeypatch
):
    """RPT-R23：預覽收尾與核發均先鎖報告列。"""
    _, _, client, base, _ = pending
    from app.services.report_state import lock_report_row

    seen = []
    source = generation._lock_source_for_completion

    def locked(db, identifier):
        seen.append("report")
        return lock_report_row(db, identifier)

    def sources(db, identifier):
        assert seen == ["report"]
        seen.append("source")
        return source(db, identifier)

    monkeypatch.setattr(generation, "lock_report_row", locked, raising=False)
    monkeypatch.setattr(generation, "_lock_source_for_completion", sources)
    response = client.post(base + ":generate")
    assert response.status_code == 200, response.text
    assert seen == ["report", "source"]


def test_revision_locks_report_before_series(pending, monkeypatch):
    """RPT-AC24：新版的前版外鍵與核發取代前版維持同向鎖序。"""
    from app.services import report_state

    _, _, client, base, _ = pending
    assert _issue(client, base).status_code == 200
    seen = []
    lock_report = report_state.lock_report_row
    lock_series = report_state._lock_series

    def report(db, identifier):
        seen.append("report")
        return lock_report(db, identifier)

    def series(db, identifier):
        assert seen == ["report"]
        seen.append("series")
        return lock_series(db, identifier)

    monkeypatch.setattr(report_state, "lock_report_row", report)
    monkeypatch.setattr(report_state, "_lock_series", series)
    response = client.post(base + ":revise", json={"previous_sent": False})
    assert response.status_code == 201, response.text
    assert seen == ["report", "series"]


@pytest.mark.parametrize("finish", ["failure", "recovery"])
def test_generation_terminal_paths_lock_report_before_attempt(
    pending, db_session, monkeypatch, finish
):
    """RPT-R23：失敗與租約回收也不能反向持 attempt 等待報告列。"""
    from datetime import timedelta

    from app.storage import get_storage_settings
    from tests.api.test_report_generation import _stuck_report

    world, user, client, base, report_id = pending
    seen = []
    lock_report = generation.lock_report_row
    claim_attempt = generation._claim_running_attempt

    def locked(db, identifier):
        seen.append("report")
        return lock_report(db, identifier)

    def claimed(db, identifier, **kwargs):
        assert seen == ["report"]
        seen.append("attempt")
        return claim_attempt(db, identifier, **kwargs)

    monkeypatch.setattr(generation, "lock_report_row", locked)
    monkeypatch.setattr(generation, "_claim_running_attempt", claimed)
    if finish == "failure":

        def unavailable(*args, **kwargs):
            raise OSError("DEMO")

        monkeypatch.setattr(generation, "convert_docx_to_pdf", unavailable)
        response = client.post(base + ":generate")
        assert response.status_code == 503, response.text
    else:
        stuck_id, _ = _stuck_report(
            db_session,
            get_storage_settings().root,
            world,
            user,
            lease=timedelta(minutes=-1),
        )
        response = client.get(
            base.rsplit("/", 1)[0] + f"/{stuck_id}/preview.docx"
        )
        assert response.status_code == 404, response.text
    assert seen == ["report", "attempt"]


@pytest.mark.parametrize("problem", ["missing", "corrupt"])
def test_issuance_photo_error_identifies_photo_like_generation(
    pending, problem
):
    """RPT-R27：核發與產製的 422 都帶問題照片 ID 及可顯示的位置。"""
    from io import BytesIO

    from app.storage import LocalStorage, get_storage_settings

    world, _, client, base, _ = pending
    variant = next(
        row
        for row in world["variants"]
        if row.evidence_id == world["overview"].id
    )
    storage = LocalStorage(get_storage_settings().root)
    storage.delete(UUID(str(variant.storage_key)))
    if problem == "corrupt":
        storage.restore(
            UUID(str(variant.storage_key)), BytesIO(b"DEMO corrupt photo")
        )
    response = _issue(client, base)
    assert response.status_code == 422, response.text
    details = response.json()["error"]["details"]
    assert details == {
        "code": "PHOTO_UNAVAILABLE",
        "photo_ids": [str(world["overview"].id)],
        "photos": [
            {
                "id": str(world["overview"].id),
                "label": "合成查核項目：總覽照片",
            }
        ],
    }
    assert client.get(base).json()["status"] == "PENDING_ISSUE"
    assert client.get(base + "/issued.docx").status_code == 404
    regenerated = client.post(base + ":generate")
    assert regenerated.status_code == 422, regenerated.text
    assert regenerated.json()["error"]["details"] == details
