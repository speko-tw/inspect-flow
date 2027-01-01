"""FEV-R22、FEV-AC41：標示印分項名稱與檢查項目，來源於上傳時固定。"""

import hashlib
from uuid import UUID, uuid4

from sqlalchemy import select

from app.models import AuditLog, Evidence, InspectionTask
from tests.api.test_evidence_read import _paths
from tests.api.test_evidence_upload import _jpeg, _upload
from tests.api.test_evidence_upload_review import _ready
from tests.api.test_result_corrections import _replacement, _world
from tests.api.test_result_follow_ups import _completed_defects, _url
from tests.api.test_results_write import _result_world


def test_upload_fixes_sheet_name_and_point_and_later_changes_do_not_redraw(
    db_session, make_client, monkeypatch, tmp_path
):
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    world, task, item, point = _ready(db_session, make_client)
    world["task"] = task
    created = _upload(world, task, item, point, _jpeg(), uuid4())
    assert created.status_code == 201, created.text
    labels = created.json()["labels"]
    sheet = db_session.get(InspectionTask, UUID(task))
    assert labels["item_title"] == sheet.name
    assert [p["sequence"] for p in labels["points"]] == [1]
    assert labels["points"][0]["title"]

    # 之後改分項名稱：標示來源不回查。
    sheet.name = "改名後的分項"
    db_session.commit()
    office_url = _paths(world)[0]
    url = f"{office_url}/{created.json()['id']}"
    assert world["admin"].get(url).json()["labels"] == labels
    listed = world["admin"].get(office_url).json()["items"]
    assert listed[0]["labels"] == labels

    # 內業改圖層：稽核仍只記原本的標示欄位，不新增鍵。
    layer = world["admin"].get(url).json()["layer"]
    layer["overrides"] = {"item_name": "內業改寫"}
    saved = world["admin"].put(url + "/office-version", json={"layer": layer})
    assert saved.status_code == 200, saved.text
    assert saved.json()["labels"]["item_title"] == "內業改寫"
    log = db_session.scalar(
        select(AuditLog).where(AuditLog.event_type == "evidence.layer_updated")
    )
    assert "points" not in log.before["labels"]
    assert "points" not in log.after["labels"]


def test_overview_photo_prints_no_check_item(
    db_session, make_client, monkeypatch, tmp_path
):
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    world, task, item, _ = _ready(db_session, make_client)
    created = _upload(
        world,
        task,
        item,
        [],
        _jpeg(),
        uuid4(),
        is_overview="true",
    )
    assert created.status_code == 201, created.text
    assert created.json()["labels"]["points"] == []


def test_replacement_refreshes_sheet_name_and_keeps_points(
    db_session, make_client, monkeypatch, tmp_path
):
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    photo = db_session.get(Evidence, UUID(w["photo"]["id"]))
    before = photo.label_source["points"]
    assert before
    sheet = db_session.get(InspectionTask, photo.task_id)
    sheet.name = "更正後的分項"
    db_session.commit()

    response = _replacement(w)
    assert response.status_code == 200, response.text
    assert response.json()["labels"]["item_title"] == "更正後的分項"
    assert response.json()["labels"]["points"] == before


def test_improvement_photo_names_the_deficient_check_item(
    db_session, make_client, monkeypatch, tmp_path
):
    """改善照片沒有項次對應，仍依缺失所屬結果印出那一個檢查項目。"""
    world = _result_world(db_session, make_client)
    _completed_defects(world, db_session, monkeypatch, tmp_path)
    point = world["points"][-1]
    image = _jpeg()
    uploaded = world["admin"].post(
        _url(world, point.source_point_id, "follow-up-photos"),
        headers={"Idempotency-Key": str(uuid4())},
        data={
            "sha256": hashlib.sha256(image).hexdigest(),
            "capture_source": "library",
        },
        files={"file": ("follow-up.jpg", image, "image/jpeg")},
    )
    assert uploaded.status_code == 201, uploaded.text
    assert uploaded.json()["point_ids"] == []
    assert uploaded.json()["labels"]["points"] == [
        {"sequence": point.sequence, "title": point.title}
    ]
