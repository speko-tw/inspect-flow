"""`needs_after_photos`：只算本輪改善的照片（SHT-R75、R88）。"""

import hashlib
from uuid import uuid4

from tests.api.test_evidence_upload import _jpeg
from tests.api.test_result_follow_ups import _completed_defects, _url
from tests.api.test_results_write import _result_world


def _photo(world, point):
    image = _jpeg()
    response = world["admin"].post(
        _url(world, point, "follow-up-photos"),
        headers={"Idempotency-Key": str(uuid4())},
        data={
            "sha256": hashlib.sha256(image).hexdigest(),
            "capture_source": "library",
        },
        files={"file": ("a.jpg", image, "image/jpeg")},
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _register(world, point, state, photo_ids=()):
    response = world["admin"].post(
        _url(world, point),
        headers={"Idempotency-Key": str(uuid4())},
        json={"state": state, "note": "DEMO", "photo_ids": list(photo_ids)},
    )
    assert response.status_code == 201, response.text


def _needed(world):
    response = world["admin"].get(
        "/api/v1/field/inspection-tasks", params={"assigned_to_me": "false"}
    )
    assert response.status_code == 200, response.text
    return response.json()["header"]["needs_after_photos"]


def test_an_earlier_rounds_photo_does_not_cover_a_new_round(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    _completed_defects(world, db_session, monkeypatch, tmp_path)
    point = world["points"][0].source_point_id
    # 三項缺失都還是待處理；改善中又沒照片的才算。
    assert _needed(world) == 0
    _register(world, point, "IMPROVING")
    assert _needed(world) == 1
    # 第一輪：附照片改善完成。
    _register(world, point, "IMPROVED", [_photo(world, point)])
    assert _needed(world) == 0
    # 第二輪：判定未通過，再登記改善中但沒有新照片；舊照片不能抵。
    _register(world, point, "IMPROVING")
    assert _needed(world) == 1
    # 這一輪補上照片後才不算。
    _register(world, point, "IMPROVING", [_photo(world, point)])
    assert _needed(world) == 0
