"""DOM-AC85：工項類別的 CRUD、唯一性、刪除保護與授權。"""

from uuid import UUID

import pytest
from sqlalchemy import select

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.models import AuditLog
from tests.db.conftest import create_root_user_with_company

URL = "/api/v1/work-categories"


@pytest.fixture
def client(db_session, make_client):
    admin = create_root_user_with_company(db_session, "DEMO1034CAT")
    admin.is_admin = True
    _, token = create_session(db_session, admin)
    db_session.commit()
    api = make_client()
    api.cookies.set(SESSION_COOKIE_NAME, token)
    return api


def create(client, name="水電", code="EL", **extra):
    return client.post(URL, json={"name": name, "code": code, **extra})


def test_create_read_update_delete_with_audit(client, db_session):
    created = create(
        client, name="  水電  ", code=" el ", name_en="Electrical"
    )
    assert created.status_code == 201
    body = created.json()
    assert body["name"] == "水電"
    assert body["code"] == "el"
    assert body["name_en"] == "Electrical"
    assert body["sort_order"] is None
    path = f"{URL}/{body['id']}"
    assert client.get(path).json() == body
    updated = client.patch(path, json={"sort_order": 3, "name_en": " "})
    assert updated.status_code == 200
    assert updated.json()["sort_order"] == 3
    assert updated.json()["name_en"] is None
    # 無變動不寫稽核。
    assert client.patch(path, json={"sort_order": 3}).status_code == 200
    assert client.delete(path).status_code == 204
    assert client.get(path).status_code == 404
    db_session.expire_all()
    events = [
        (log.event_type, log.before, log.after)
        for log in db_session.scalars(
            select(AuditLog)
            .where(AuditLog.entity_id == UUID(body["id"]))
            .order_by(AuditLog.created_at)
        )
    ]
    assert [event for event, _, _ in events] == [
        "work_category.created",
        "work_category.updated",
        "work_category.deleted",
    ]
    assert events[1][1:] == (
        {"sort_order": None, "name_en": "Electrical"},
        {"sort_order": 3, "name_en": None},
    )


def test_name_and_code_are_unique_case_insensitively(client):
    assert create(client, "水電", "EL").status_code == 201
    same_name = create(client, "水電", "E2")
    assert same_name.status_code == 409
    assert same_name.json()["error"]["code"] == "work_category.name_conflict"
    same_code = create(client, "電力", "el")
    assert same_code.status_code == 409
    assert same_code.json()["error"]["code"] == "work_category.code_conflict"
    other = create(client, "空調", "HV").json()
    clash = client.patch(f"{URL}/{other['id']}", json={"code": "El"})
    assert clash.status_code == 409
    assert clash.json()["error"]["code"] == "work_category.code_conflict"


@pytest.mark.parametrize(
    "payload,path,code",
    [
        ({"code": "EL"}, "/name", "field.required"),
        ({"name": "水電"}, "/code", "field.required"),
        ({"name": "水電", "code": "E"}, "/code", "field.too_short"),
        ({"name": "水電", "code": "ABCDEFGHI"}, "/code", "field.too_long"),
        ({"name": "水電", "code": "E-L"}, "/code", "field.invalid"),
        ({"name": "水電", "code": "電力"}, "/code", "field.invalid"),
        ({"name": "水" * 65, "code": "EL"}, "/name", "field.too_long"),
        (
            {"name": "水電", "code": "EL", "name_en": "E" * 129},
            "/name_en",
            "field.too_long",
        ),
        (
            {"name": "水電", "code": "EL", "sort_order": -1},
            "/sort_order",
            "field.out_of_range",
        ),
    ],
)
def test_invalid_fields_point_to_the_field(client, payload, path, code):
    rejected = client.post(URL, json=payload)
    assert rejected.status_code == 422
    assert {"path": path, "code": code} in rejected.json()["error"]["fields"]


def test_code_accepts_two_to_eight_alphanumerics(client):
    assert create(client, "甲", "A1").status_code == 201
    assert create(client, "乙", "abcd1234").status_code == 201


def test_list_is_paged(client):
    for index in range(3):
        create(client, f"類別{index}", f"C{index}")
    first = client.get(URL, params={"limit": 2}).json()
    assert len(first["items"]) == 2
    assert first["next_cursor"]
    rest = client.get(
        URL, params={"limit": 2, "cursor": first["next_cursor"]}
    ).json()
    assert len(rest["items"]) == 1
    assert rest["next_cursor"] is None


def test_in_use_category_cannot_be_deleted(client):
    category = create(client).json()
    company = client.post("/api/v1/companies", json={"name": "示範廠商"})
    company_path = f"/api/v1/companies/{company.json()['id']}"
    client.put(
        company_path + "/work-categories",
        json={"work_category_ids": [category["id"]]},
    )
    blocked = client.delete(f"{URL}/{category['id']}")
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "work_category.in_use"
    client.put(
        company_path + "/work-categories", json={"work_category_ids": []}
    )
    assert client.delete(f"{URL}/{category['id']}").status_code == 204


def test_missing_category_is_404(client):
    missing = f"{URL}/018f0000-0000-7000-8000-000000000000"
    assert client.get(missing).status_code == 404
    assert client.patch(missing, json={"name": "x"}).status_code == 404
    assert client.delete(missing).status_code == 404


def test_only_admin_can_use_the_endpoints(db_session, make_client, client):
    category = create(client).json()
    user = create_root_user_with_company(db_session, "DEMO1034PLAIN")
    user.is_admin = False
    user.is_system = False
    _, token = create_session(db_session, user)
    db_session.commit()
    other = make_client()
    other.cookies.set(SESSION_COOKIE_NAME, token)
    path = f"{URL}/{category['id']}"
    for method, target, kwargs in (
        ("get", URL, {}),
        ("post", URL, {"json": {"name": "甲", "code": "AB"}}),
        ("get", path, {}),
        ("patch", path, {"json": {"name": "乙"}}),
        ("delete", path, {}),
    ):
        assert getattr(other, method)(target, **kwargs).status_code == 403
    assert make_client().get(URL).status_code == 401
