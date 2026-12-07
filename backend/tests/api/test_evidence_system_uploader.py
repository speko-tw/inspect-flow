"""#946：系統帳號上傳的照片，檢驗人員一律顯示「系統管理員」。"""

from uuid import UUID, uuid4

from sqlalchemy import select

from app.models import Evidence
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
