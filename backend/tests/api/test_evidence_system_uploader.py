"""#946：系統帳號上傳的照片，檢驗人員一律顯示「系統管理員」。"""

from uuid import UUID, uuid4

from sqlalchemy import select

from app.models import Evidence, TaskCorrection
from tests.api.test_evidence_read import _paths
from tests.api.test_evidence_upload import _jpeg, _upload
from tests.api.test_evidence_upload_review import _ready


def _make_system_account(db_session, user) -> None:
    """依 DOM-R50 把測試用 Admin 改成內建系統帳號（無公司、無姓名）。"""
    user.username = "admin"
    user.is_system = True
    user.is_admin = True
    user.company_id = None
    user.employee_no = None
    user.department = None
    user.location = None
    user.name_en = None
    user.name_zh = None
    user.email = None
    db_session.commit()


def test_system_account_upload_is_labelled_as_system_administrator(
    db_session, make_client, monkeypatch, tmp_path
):
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    world, task, item, point = _ready(db_session, make_client)
    world["task"] = task
    name = world["field_user"].name_zh
    _make_system_account(db_session, world["admin_user"])

    me = world["admin"].get("/api/v1/auth/me").json()
    assert me["is_system"] is True and me["name_zh"] is None

    system = _upload(
        world, task, item, point, _jpeg(), uuid4(), client=world["admin"]
    )
    assert system.status_code == 201, system.text
    assert system.json()["labels"]["uploader_name"] == "系統管理員"

    ordinary = _upload(world, task, item, point, _jpeg(), uuid4())
    assert ordinary.status_code == 201, ordinary.text
    assert ordinary.json()["labels"]["uploader_name"] == name
    assert world["field"].get("/api/v1/auth/me").json()["is_system"] is False

    # 身分快照仍如實保存「沒有姓名」，只有顯示層換成固定文字。
    row = db_session.scalar(
        select(Evidence).where(Evidence.id == UUID(system.json()["id"]))
    )
    assert row is not None
    assert row.uploader_snapshot["name_zh"] is None
    assert row.label_source["uploader_name"] == "系統管理員"

    office_url, field_url, _ = _paths(world)
    expected = {system.json()["id"]: "系統管理員", ordinary.json()["id"]: name}
    for client, url in (
        (world["field"], field_url + "/photos"),
        (world["admin"], office_url),
    ):
        items = client.get(url).json()["items"]
        assert {
            photo["id"]: photo["uploaded_by"]["name_zh"] for photo in items
        } == expected

    detail = world["admin"].get(f"{office_url}/{system.json()['id']}")
    assert detail.status_code == 200, detail.text
    assert detail.json()["uploaded_by"]["name_zh"] == "系統管理員"
    assert detail.json()["labels"]["uploader_name"] == "系統管理員"


def test_legacy_system_photo_without_name_is_filled_in_editor_and_render(
    db_session, make_client, monkeypatch, tmp_path
):
    """舊資料來源缺姓名：詳情、PUT 回應與重新合成輸入都是系統管理員。"""
    from app.services import evidence_office

    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    world, task, item, point = _ready(db_session, make_client)
    world["task"] = task
    _make_system_account(db_session, world["admin_user"])
    created = _upload(
        world, task, item, point, _jpeg(), uuid4(), client=world["admin"]
    )
    assert created.status_code == 201, created.text
    photo = db_session.get(Evidence, UUID(created.json()["id"]))
    assert photo is not None
    # 模擬 #946 之前保存的來源：系統帳號沒有姓名，來源為 null。
    photo.label_source = {**photo.label_source, "uploader_name": None}
    db_session.commit()

    url = _paths(world)[0] + f"/{photo.id}"
    detail = world["admin"].get(url).json()
    assert detail["uploaded_by"]["name_zh"] == "系統管理員"
    assert detail["labels"]["uploader_name"] == "系統管理員"

    seen = []
    original = evidence_office.render_office

    def record(content, source, *args, **kwargs):
        seen.append(source["uploader_name"])
        return original(content, source, *args, **kwargs)

    monkeypatch.setattr(evidence_office, "render_office", record)
    edited = world["admin"].put(url + "/office-version", json={"rotation": 90})
    assert edited.status_code == 200, edited.text
    assert edited.json()["labels"]["uploader_name"] == "系統管理員"
    assert seen == ["系統管理員"]

    # 不改寫保存的來源；列表也套用同一規則。
    db_session.expire_all()
    assert (
        db_session.get(Evidence, photo.id).label_source["uploader_name"]
        is None
    )
    listed = world["admin"].get(_paths(world)[0]).json()["items"]
    assert listed[0]["labels"]["uploader_name"] == "系統管理員"


def _labels_and_cards(w):
    """同一張照片的標示與兩種卡片名稱（內業與現場）。"""
    base = f"/api/v1/inspection-tasks/{w['task_id']}/photos"
    office = w["admin"].get(f"{base}/{w['photo']['id']}").json()
    field = (
        w["field"]
        .get(f"/api/v1/field/inspection-tasks/{w['task_id']}/photos")
        .json()["items"]
    )
    card = next(p for p in field if p["id"] == w["photo"]["id"])
    return (
        office["labels"]["uploader_name"],
        office["uploaded_by"]["name_zh"],
        card["uploaded_by"]["name_zh"],
    )


def test_correction_labels_follow_the_correcting_account(
    db_session, make_client, monkeypatch, tmp_path
):
    """更正取代後，卡片名稱跟標示一致；created_by 的權限語意不變。"""
    from tests.api.test_result_corrections import _replacement, _world

    w = _world(db_session, make_client, monkeypatch, tmp_path)
    ordinary = w["field_user"].name_zh
    assert _labels_and_cards(w) == (ordinary,) * 3

    # 系統帳號更正一般帳號的照片：兩處都是系統管理員。
    _make_system_account(db_session, w["admin_user"])
    first = _replacement(w, client=w["admin"])
    assert first.status_code == 200, first.text
    w["photo"] = first.json()
    assert _labels_and_cards(w) == ("系統管理員",) * 3
    photo = db_session.get(Evidence, UUID(w["photo"]["id"]))
    assert photo is not None and photo.created_by == w["field_user"].id

    # 一般帳號再更正：回到該帳號的姓名。
    second = _replacement(w, content=_jpeg_variant(), client=w["field"])
    assert second.status_code == 200, second.text
    w["photo"] = second.json()
    assert _labels_and_cards(w) == (ordinary,) * 3

    # 系統帳號建立的照片，由一般帳號更正：兩處都是該一般帳號姓名。
    db_session.expire_all()
    photo = db_session.get(Evidence, UUID(w["photo"]["id"]))
    assert photo is not None
    photo.created_by = w["admin_user"].id
    for row in db_session.scalars(
        select(TaskCorrection).where(TaskCorrection.target_id == photo.id)
    ):
        db_session.delete(row)
    photo.uploader_snapshot = {**photo.uploader_snapshot, "name_zh": None}
    db_session.commit()
    third = _replacement(
        w, content=_jpeg_variant((10, 120, 60)), client=w["field"]
    )
    assert third.status_code == 200, third.text
    w["photo"] = third.json()
    assert _labels_and_cards(w) == (ordinary,) * 3


def _jpeg_variant(color=(20, 20, 200)) -> bytes:
    import io

    from PIL import Image

    out = io.BytesIO()
    Image.new("RGB", (1200, 800), color).save(out, "JPEG", quality=90)
    return out.getvalue()
