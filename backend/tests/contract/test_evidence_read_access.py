"""FEV-AC13：真實端點的兩層權限、資源隱藏與失效照片契約。"""

from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest

from app.models import Evidence, InspectionTask
from tests.api.test_evidence_read import (
    _add_photo,
    _paths,
)
from tests.api.test_evidence_read import (
    read_world as read_world,
)
from tests.api.test_inspection_planning_api import _dispatched_field_task
from tests.fixed_roles import set_member_role


def test_ac13_two_layer_role_matrix_and_u7_ruling(read_world):
    w = read_world
    photo = _add_photo(w)
    base, field, detail = _paths(w, photo)
    paths = [
        field + "/evidence",
        field + "/photos",
        base,
        detail,
        detail + "/image",
        detail + "/image?variant=office",
    ]
    # 固定角色（FEV-R12）：查核人員以上讀兩層；查閱人員只讀內業層，
    # 現場層還要是被指派人；沒有角色的成員與非成員都被擋。
    expected = {
        "field": [200] * 6,
        "field_reader": [200] * 6,
        "reader": [404, 404, 200, 200, 200, 200],
        "plain": [404, 404, 403, 403, 403, 403],
        "outsider": [404, 404, 403, 403, 403, 403],
        "admin": [200] * 6,
    }
    for name, statuses in expected.items():
        for path, status in zip(paths, statuses, strict=True):
            response = w[name].get(path)
            assert response.status_code == status, (name, path, response.text)
    anonymous = w["make_client"]()
    for path in paths:
        assert anonymous.get(path).status_code == 401
    anonymous.close()
    db = w["db"]
    # 收回角色（失去專案內的固定角色）：現場層 403，與專案隱藏規則分開。
    set_member_role(
        db,
        project_id=w["project"].id,
        user_id=w["field_user"].id,
        role=None,
    )
    for path, status in zip(
        paths, [404, 404, 403, 403, 403, 403], strict=True
    ):
        response = w["field"].get(path)
        assert response.status_code == status, (path, response.text)


@pytest.mark.parametrize("kind", ["deleted", "voided"])
def test_ac10_ac11_invalidated_photos_visible_only_to_office(read_world, kind):
    w = read_world
    photo = _add_photo(w)
    db = w["db"]
    row = db.get(Evidence, UUID(photo["id"]))
    if kind == "deleted":
        actor_id = w["field_user"].id
        row.deleted_at = datetime.now(UTC)
        row.deleted_by = actor_id
    else:
        row.voided_at = datetime.now(UTC)
        row.void_reason = "STANDARD_CHANGED"
    db.commit()
    base, field, detail = _paths(w, photo)
    assert w["field"].get(field + "/photos").json()["items"] == []
    coverage = w["field"].get(field + "/evidence").json()
    assert coverage["items"][0]["points"][0]["photo_count"] == 0
    # 作廢、已刪除照片限專案查核人員以上（FEV-R12）：查核人員可看，
    # 查閱人員看不到（詳情與圖檔 404、列表不含、要求看歷史 403）。
    paths = (detail, detail + "/image", detail + "/image?variant=office")
    for path in paths:
        response = w["field"].get(path)
        assert response.status_code == 200, response.text
        assert w["reader"].get(path).status_code == 404
    assert len(w["field"].get(base).json()["items"]) == 1
    assert len(w["field"].get(base, params={kind: True}).json()["items"]) == 1
    assert w["field"].get(base, params={kind: False}).json()["items"] == []
    assert w["reader"].get(base).json()["items"] == []
    assert w["reader"].get(base, params={kind: True}).status_code == 403


def test_cross_task_resources_and_draft_are_hidden(read_world):
    w = read_world
    photo = _add_photo(w)
    _add_photo(w)
    _, other_task = _dispatched_field_task(w, "另一任務", w["field_user"].id)
    base, field, detail = _paths(w, photo)
    for suffix in ("", "/image"):
        path = detail.replace(w["task"], other_task) + suffix
        assert w["reader"].get(path).status_code == 404
        assert w["admin"].get(path).status_code == 404
    cursor = w["reader"].get(base, params={"limit": 1}).json()["next_cursor"]
    assert cursor is not None
    other_list = base.replace(w["task"], other_task)
    assert (
        w["reader"].get(other_list, params={"cursor": cursor}).status_code
        == 422
    )
    missing = str(uuid4())
    assert (
        w["reader"].get(detail.replace(photo["id"], missing)).status_code
        == 404
    )
    assert (
        w["field"]
        .get(field.replace(w["task"], missing) + "/photos")
        .status_code
        == 404
    )
    db = w["db"]
    task = db.get(InspectionTask, UUID(w["task"]))
    task.status = "DRAFT"
    db.commit()
    # SHT-R58：草稿全部端點對查核／查閱人員與不存在一致。
    for client in (w["field"], w["field_reader"], w["reader"]):
        for path in (
            field + "/photos",
            field + "/evidence",
            base,
            detail,
            detail + "/image",
            detail + "/image?variant=office",
        ):
            hidden = client.get(path)
            missing = client.get(path.replace(w["task"], str(uuid4())))
            assert hidden.status_code == missing.status_code == 404
            assert hidden.content == missing.content
            assert (
                hidden.headers["content-type"]
                == (missing.headers["content-type"])
            )
    set_member_role(
        db,
        project_id=w["project"].id,
        user_id=w["field_reader_user"].id,
        role="engineer",
    )
    for client in (w["field_reader"], w["admin"]):
        for path in (base, detail, detail + "/image"):
            visible = client.get(path)
            assert visible.status_code == 200, visible.text
    task.status = "PENDING"
    db.commit()
    for path in (base, detail, detail + "/image"):
        visible = w["reader"].get(path)
        assert visible.status_code == 200, visible.text
