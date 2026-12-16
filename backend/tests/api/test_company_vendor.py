"""DOM-AC84～AC91：公司廠商資料、承接工項與聯絡窗口的 HTTP 行為。

測試資料一律是示範值；手機號碼用明顯的假值（0900-000-xxx）。
"""

from uuid import UUID

import pytest
from sqlalchemy import select

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.main import create_app
from app.models import AuditLog, Company, CompanyContact
from app.services.company_vendor import (
    VendorRequirementsError,
    check_vendor_requirements,
    require_vendor_ready,
)
from tests.db.conftest import create_root_user_with_company


@pytest.fixture
def vendor_api(db_session, make_client):
    admin = create_root_user_with_company(db_session, "DEMO1034ADMIN")
    admin.is_admin = True
    db_session.flush()
    _, token = create_session(db_session, admin)
    db_session.commit()
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    created = client.post("/api/v1/companies", json={"name": "示範廠商甲"})
    assert created.status_code == 201
    return client, f"/api/v1/companies/{created.json()['id']}", admin


def contact(name, phone="0900-000-001", **extra):
    return {"name": name, "phone": phone, **extra}


def audit_rows(db_session, company_id, event):
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(AuditLog)
            .where(
                AuditLog.entity_id == UUID(company_id),
                AuditLog.event_type == event,
            )
            .order_by(AuditLog.created_at)
        )
    )


def test_new_columns_default_to_empty(vendor_api):
    client, path, _ = vendor_api
    assert client.get(path + "/vendor-profile").json() == {
        "vendor_code": None,
        "erp_vendor_code": None,
        "remarks": None,
        "work_scope": None,
    }
    assert client.get(path + "/contacts").json() == {"items": []}


def test_vendor_profile_trims_clears_and_audits(vendor_api, db_session):
    client, path, admin = vendor_api
    saved = client.patch(
        path + "/vendor-profile",
        json={
            "vendor_code": "  XX-01  ",
            "erp_vendor_code": "ERP-0001",
            "remarks": "示範備註",
            "work_scope": "  空調\n消防  ",
        },
    )
    assert saved.status_code == 200
    assert saved.json()["vendor_code"] == "XX-01"
    assert saved.json()["work_scope"] == "空調\n消防"
    cleared = client.patch(
        path + "/vendor-profile", json={"erp_vendor_code": "  "}
    )
    assert cleared.json() == {
        "vendor_code": "XX-01",
        "erp_vendor_code": None,
        "remarks": "示範備註",
        "work_scope": "空調\n消防",
    }
    # 省略保留；null/空白清空，純文字可超過備註上限。
    assert (
        client.patch(path + "/vendor-profile", json={}).json()["work_scope"]
        == "空調\n消防"
    )
    null_scope = client.patch(
        path + "/vendor-profile", json={"work_scope": None}
    )
    assert null_scope.json()["work_scope"] is None
    long_text = "承接工項" * 600
    long_saved = client.patch(
        path + "/vendor-profile", json={"work_scope": long_text}
    )
    assert long_saved.status_code == 200
    assert long_saved.json()["work_scope"] == long_text
    cleared_scope = client.patch(
        path + "/vendor-profile", json={"work_scope": "   "}
    )
    assert cleared_scope.json()["work_scope"] is None
    # 無變動不寫稽核。
    assert client.patch(path + "/vendor-profile", json={}).status_code == 200
    company_id = path.rsplit("/", 1)[1]
    logs = audit_rows(db_session, company_id, "company.vendor_profile_updated")
    assert len(logs) == 5
    assert logs[0].before == {
        "vendor_code": None,
        "erp_vendor_code": None,
        "remarks": None,
        "work_scope": None,
    }
    assert logs[1].before == {"erp_vendor_code": "ERP-0001"}
    assert logs[1].after == {"erp_vendor_code": None}
    assert logs[0].after["work_scope"] == "空調\n消防"
    assert logs[2].before == {"work_scope": "空調\n消防"}
    assert logs[2].after == {"work_scope": None}
    assert logs[3].before == {"work_scope": None}
    assert logs[4].before == {"work_scope": long_text}
    assert logs[4].after == {"work_scope": None}
    assert db_session.get(Company, UUID(company_id)).updated_by == admin.id


@pytest.mark.parametrize(
    "field,limit",
    [("vendor_code", 32), ("erp_vendor_code", 32), ("remarks", 2000)],
)
def test_vendor_profile_length_limits(vendor_api, field, limit):
    client, path, _ = vendor_api
    assert (
        client.patch(path + "/vendor-profile", json={field: "A" * limit})
        .json()[field]
        .startswith("A")
    )
    rejected = client.patch(
        path + "/vendor-profile", json={field: "A" * (limit + 1)}
    )
    assert rejected.status_code == 422
    assert {"path": f"/{field}", "code": "field.too_long"} in (
        rejected.json()["error"]["fields"]
    )


def test_vendor_profile_rejects_unknown_fields(vendor_api):
    client, path, _ = vendor_api
    assert (
        client.patch(path + "/vendor-profile", json={"name": "x"}).status_code
        == 422
    )


def test_vendor_code_is_unique_case_insensitively(vendor_api):
    client, path, _ = vendor_api
    other = client.post("/api/v1/companies", json={"name": "示範廠商乙"})
    other_path = f"/api/v1/companies/{other.json()['id']}"
    assert (
        client.patch(
            path + "/vendor-profile", json={"vendor_code": "Demo-01"}
        ).status_code
        == 200
    )
    duplicate = client.patch(
        other_path + "/vendor-profile", json={"vendor_code": "DEMO-01"}
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "company.vendor_code_conflict"
    # 空值不互相衝突；改成不同代碼可以成功。
    assert (
        client.patch(
            other_path + "/vendor-profile", json={"vendor_code": "DEMO-02"}
        ).status_code
        == 200
    )
    # 自己重送相同代碼（大小寫不同）不算衝突。
    assert (
        client.patch(
            path + "/vendor-profile", json={"vendor_code": "demo-01"}
        ).status_code
        == 200
    )


def test_contacts_replace_primary_rules_and_order(vendor_api):
    client, path, _ = vendor_api
    first = client.put(
        path + "/contacts",
        json={"items": [contact("示範窗口一")]},
    )
    assert first.status_code == 200
    # 只有一位時自動設為主要窗口。
    assert [item["is_primary"] for item in first.json()["items"]] == [True]
    one = first.json()["items"][0]["id"]
    three = client.put(
        path + "/contacts",
        json={
            "items": [
                {"id": one, **contact("示範窗口一"), "is_primary": False},
                contact("示範窗口二", "0900-000-002", is_primary=True),
                contact("示範窗口三", "0900-000-003", title="工地主任"),
            ]
        },
    )
    assert three.status_code == 200
    items = three.json()["items"]
    assert [item["name"] for item in items] == [
        "示範窗口一",
        "示範窗口二",
        "示範窗口三",
    ]
    assert [item["is_primary"] for item in items] == [False, True, False]
    assert items[0]["id"] == one
    assert items[2]["title"] == "工地主任"
    # 改主要窗口、刪除一位。
    switched = client.put(
        path + "/contacts",
        json={
            "items": [
                {**items[0], "is_primary": True},
                {**items[2], "is_primary": False},
            ]
        },
    )
    assert switched.status_code == 200
    assert [i["is_primary"] for i in switched.json()["items"]] == [True, False]
    assert client.get(path + "/contacts").json() == switched.json()
    # 清空整份清單是允許的（既有公司可以沒有窗口）。
    assert client.put(path + "/contacts", json={"items": []}).json() == {
        "items": []
    }


@pytest.mark.parametrize(
    "items,path_suffix,code",
    [
        ([{"phone": "0900-000-001"}], "/contacts/0/name", "field.required"),
        ([{"name": "示範窗口"}], "/contacts/0/phone", "field.required"),
        (
            [contact("示範窗口"), contact(" ", "0900-000-002")],
            "/contacts/1/name",
            "field.required",
        ),
        ([contact("甲" * 129)], "/contacts/0/name", "field.too_long"),
        (
            [contact("示範窗口", "1" * 33)],
            "/contacts/0/phone",
            "field.too_long",
        ),
        (
            [contact("示範窗口", email="a" * 255)],
            "/contacts/0/email",
            "field.too_long",
        ),
        (
            [contact("甲"), contact("乙", "0900-000-002")],
            "/contacts",
            "field.required",
        ),
        (
            [
                contact("甲", is_primary=True),
                contact("乙", "0900-000-002", is_primary=True),
            ],
            "/contacts",
            "field.invalid",
        ),
    ],
)
def test_contacts_validation_points_to_the_row(
    vendor_api, items, path_suffix, code
):
    client, path, _ = vendor_api
    rejected = client.put(path + "/contacts", json={"items": items})
    assert rejected.status_code == 422
    assert {"path": path_suffix, "code": code} in (
        rejected.json()["error"]["fields"]
    )
    assert client.get(path + "/contacts").json() == {"items": []}


def test_contacts_reject_foreign_and_duplicate_ids(vendor_api):
    client, path, _ = vendor_api
    other = client.post("/api/v1/companies", json={"name": "示範廠商乙"})
    other_path = f"/api/v1/companies/{other.json()['id']}"
    foreign = client.put(
        other_path + "/contacts", json={"items": [contact("示範窗口")]}
    ).json()["items"][0]["id"]
    rejected = client.put(
        path + "/contacts",
        json={"items": [{"id": foreign, **contact("示範窗口")}]},
    )
    assert rejected.status_code == 422
    assert rejected.json()["error"]["fields"][0]["path"] == "/contacts/0/id"
    mine = client.put(
        path + "/contacts", json={"items": [contact("示範窗口")]}
    ).json()["items"][0]["id"]
    twice = client.put(
        path + "/contacts",
        json={
            "items": [
                {"id": mine, **contact("甲"), "is_primary": True},
                {"id": mine, **contact("乙")},
            ]
        },
    )
    assert twice.status_code == 422


def test_contact_audit_masks_personal_data(vendor_api, db_session):
    client, path, _ = vendor_api
    company_id = path.rsplit("/", 1)[1]
    created = client.put(
        path + "/contacts",
        json={
            "items": [
                contact(
                    "示範窗口",
                    "0900-000-123",
                    title="經理",
                    email="demo.person@example.test",
                )
            ]
        },
    ).json()["items"][0]
    log = audit_rows(db_session, company_id, "company.contacts_updated")[0]
    assert log.before == {"contacts": []}
    serialized = str(log.after)
    # 完整手機與 Email 絕不進稽核；只留遮罩後的值。
    assert "0900-000-123" not in serialized
    assert "demo.person" not in serialized
    assert "*********123" in serialized
    assert "d***@example.test" in serialized
    assert "主要窗口" in serialized
    # 只改手機中間碼：遮罩相同，稽核仍須留下「有變更」。
    client.put(
        path + "/contacts",
        json={
            "items": [
                {
                    **created,
                    "phone": "0900-999-123",
                    "email": "demo.person@example.test",
                }
            ]
        },
    )
    logs = audit_rows(db_session, company_id, "company.contacts_updated")
    assert len(logs) == 2
    assert "聯絡方式已變更" in str(logs[1].after)
    assert "0900-999-123" not in str(logs[1].after)
    # 內容完全相同的重送不寫稽核。
    again = client.get(path + "/contacts").json()["items"]
    client.put(path + "/contacts", json={"items": again})
    assert (
        len(audit_rows(db_session, company_id, "company.contacts_updated"))
        == 2
    )


def test_checks_report_missing_vendor_fields_and_tax_id_duplicates(
    vendor_api, db_session
):
    client, path, _ = vendor_api
    checks = client.get(path + "/checks").json()
    assert checks == {
        "missing_for_vendor": [
            "/report_name",
            "/vendor_code",
            "/contacts",
        ],
        "tax_id_duplicates": [],
    }
    client.patch(path + "/report-profile", json={"report_name": "示範全名"})
    client.patch(path + "/vendor-profile", json={"vendor_code": "XX-01"})
    # DOM-R88：承接工項選填，沒填也已齊全（負責人裁定，#1088）。
    client.put(path + "/contacts", json={"items": [contact("示範窗口")]})
    assert client.get(path + "/checks").json()["missing_for_vendor"] == []
    company = db_session.get(Company, UUID(path.rsplit("/", 1)[1]))
    assert check_vendor_requirements(db_session, company) == []
    require_vendor_ready(db_session, company)
    # 統編重複只提示，不阻擋任何一家儲存。
    other = client.post("/api/v1/companies", json={"name": "示範廠商乙"})
    other_path = f"/api/v1/companies/{other.json()['id']}"
    assert (
        client.patch(
            path + "/report-profile", json={"tax_id": "00000000"}
        ).status_code
        == 200
    )
    assert (
        client.patch(
            other_path + "/report-profile", json={"tax_id": "00000000"}
        ).status_code
        == 200
    )
    duplicates = client.get(other_path + "/checks").json()["tax_id_duplicates"]
    assert [item["name"] for item in duplicates] == ["示範廠商甲"]
    assert client.get(path + "/checks").json()["tax_id_duplicates"] == [
        {"id": other.json()["id"], "name": "示範廠商乙"}
    ]


def test_require_vendor_ready_names_every_missing_field(
    vendor_api, db_session
):
    client, path, _ = vendor_api
    company = db_session.get(Company, UUID(path.rsplit("/", 1)[1]))
    with pytest.raises(VendorRequirementsError) as caught:
        require_vendor_ready(db_session, company)
    assert caught.value.missing == [
        "/report_name",
        "/vendor_code",
        "/contacts",
    ]


@pytest.mark.parametrize("work_scope", [None, "", "   ", "空調\n消防"])
def test_work_scope_never_counts_as_missing_for_vendor(
    vendor_api, db_session, work_scope
):
    """DOM-R88：承接工項選填，空白、清空或有值的檢查結果都相同。"""
    client, path, _ = vendor_api
    client.patch(path + "/report-profile", json={"report_name": "示範全名"})
    client.patch(path + "/vendor-profile", json={"vendor_code": "XX-01"})
    client.put(path + "/contacts", json={"items": [contact("示範窗口")]})
    if work_scope is not None:
        client.patch(path + "/vendor-profile", json={"work_scope": work_scope})
    assert client.get(path + "/checks").json()["missing_for_vendor"] == []
    company = db_session.get(Company, UUID(path.rsplit("/", 1)[1]))
    assert check_vendor_requirements(db_session, company) == []
    require_vendor_ready(db_session, company)


def test_existing_company_flows_do_not_require_vendor_fields(vendor_api):
    client, path, _ = vendor_api
    # 本公司、業主等既有公司不必補填；停用、改名照常運作。
    assert client.patch(path, json={"name": "示範廠商丙"}).status_code == 200
    assert (
        client.put(path + "/active", json={"is_active": False}).status_code
        == 200
    )


def test_company_deletion_cascades_contacts(vendor_api, db_session):
    client, path, _ = vendor_api
    client.patch(path + "/vendor-profile", json={"work_scope": "空調"})
    client.put(path + "/contacts", json={"items": [contact("示範窗口")]})
    company = db_session.get(Company, UUID(path.rsplit("/", 1)[1]))
    db_session.expire_all()
    assert db_session.scalars(select(CompanyContact)).all()
    db_session.delete(company)
    db_session.commit()
    assert db_session.scalars(select(CompanyContact)).all() == []


def test_retired_audit_event_remains_readable(vendor_api, db_session):
    client, path, admin = vendor_api
    company_id = UUID(path.rsplit("/", 1)[1])
    row = AuditLog(
        created_by=admin.id,
        actor_snapshot="管理者．示範公司",
        event_type="company.work_categories_updated",
        entity_type="company",
        entity_id=company_id,
        before={"work_category_codes": ["EL"]},
        after={"work_category_codes": ["HV"]},
    )
    db_session.add(row)
    db_session.commit()
    response = client.get(
        "/api/v1/audit-logs",
        params={"event_type": "company.work_categories_updated"},
    )
    assert response.status_code == 200
    item = next(
        entry
        for entry in response.json()["items"]
        if entry["id"] == str(row.id)
    )
    assert item["event_type"] == "company.work_categories_updated"
    assert item["before"] == {"work_category_codes": ["EL"]}
    assert item["after"] == {"work_category_codes": ["HV"]}


def test_retired_work_category_routes_are_absent(vendor_api):
    client, path, _ = vendor_api
    assert client.get("/api/v1/work-categories").status_code == 404
    assert client.get(path + "/work-categories").status_code == 404
    paths = create_app().openapi()["paths"]
    assert "/api/v1/work-categories" not in paths
    assert f"{path.removeprefix('/api/v1')}/work-categories" not in paths


def test_non_admin_cannot_read_or_write(vendor_api, db_session, make_client):
    _, path, _ = vendor_api
    user = create_root_user_with_company(db_session, "DEMO1034USER")
    user.is_admin = False
    user.is_system = False
    _, token = create_session(db_session, user)
    db_session.commit()
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    for method, suffix, kwargs in (
        ("get", "/vendor-profile", {}),
        ("patch", "/vendor-profile", {"json": {"vendor_code": "X1"}}),
        ("get", "/contacts", {}),
        ("put", "/contacts", {"json": {"items": []}}),
        ("get", "/checks", {}),
    ):
        assert (
            getattr(client, method)(path + suffix, **kwargs).status_code == 403
        )
    anonymous = make_client()
    assert anonymous.get(path + "/contacts").status_code == 401


def test_reordering_contacts_is_saved_and_audited_with_masked_values(
    vendor_api, db_session
):
    client, path, _ = vendor_api
    company_id = path.rsplit("/", 1)[1]
    first = client.put(
        path + "/contacts",
        json={
            "items": [
                contact("示範窗口一", "0900-000-111", is_primary=True),
                contact("示範窗口二", "0900-000-222"),
            ]
        },
    ).json()["items"]
    swapped = [first[1], first[0]]
    again = client.put(path + "/contacts", json={"items": swapped})
    assert again.status_code == 200
    assert [item["name"] for item in again.json()["items"]] == [
        "示範窗口二",
        "示範窗口一",
    ]
    # 主要窗口沒變，內容也沒變；只有順序不同，仍要寫稽核。
    logs = audit_rows(db_session, company_id, "company.contacts_updated")
    assert len(logs) == 2
    assert logs[1].before != logs[1].after
    assert any(
        line.startswith("第1位｜示範窗口二")
        for line in logs[1].after["contacts"]
    )
    serialized = str(logs[1].after) + str(logs[1].before)
    assert "0900-000-222" not in serialized
    # 相同順序重送不再寫稽核。
    client.put(path + "/contacts", json={"items": again.json()["items"]})
    assert (
        len(audit_rows(db_session, company_id, "company.contacts_updated"))
        == 2
    )


def test_contacts_have_no_item_count_limit(vendor_api):
    client, path, _ = vendor_api
    items = [
        contact(f"示範窗口{n}", f"0900-{n:06d}", is_primary=n == 0)
        for n in range(201)
    ]
    saved = client.put(path + "/contacts", json={"items": items})
    assert saved.status_code == 200, saved.text
    assert len(saved.json()["items"]) == 201
    assert len(client.get(path + "/contacts").json()["items"]) == 201


def test_swapping_contacts_with_identical_masked_text_is_still_audited(
    vendor_api, db_session
):
    """同名同職稱、手機只差中間碼：遮罩後文字相同，互換仍要有紀錄。"""
    client, path, _ = vendor_api
    company_id = path.rsplit("/", 1)[1]
    first = client.put(
        path + "/contacts",
        json={
            "items": [
                contact(
                    "示範窗口", "0900-111-789", title="經理", is_primary=True
                ),
                contact("示範窗口", "0900-222-789", title="經理"),
            ]
        },
    ).json()["items"]
    swapped = client.put(
        path + "/contacts", json={"items": [first[1], first[0]]}
    )
    assert swapped.status_code == 200
    assert [item["id"] for item in swapped.json()["items"]] == [
        first[1]["id"],
        first[0]["id"],
    ]
    logs = audit_rows(db_session, company_id, "company.contacts_updated")
    # 建立一筆、互換一筆；互換那筆前後不同且不含個資。
    assert len(logs) == 2
    assert logs[1].before != logs[1].after
    serialized = str(logs[1].before) + str(logs[1].after)
    assert "窗口順序已調整（原第2位）" in serialized
    assert "窗口順序已調整（原第1位）" in serialized
    assert "0900-111-789" not in serialized
    assert "0900-222-789" not in serialized
    # 再送一次相同內容不寫稽核。
    client.put(path + "/contacts", json={"items": swapped.json()["items"]})
    assert (
        len(audit_rows(db_session, company_id, "company.contacts_updated"))
        == 2
    )


def test_resending_a_contact_without_id_replaces_it_with_a_distinct_audit(
    vendor_api, db_session
):
    """不帶 id 重送相同內容＝刪舊建新：回 200，稽核前後可區別且不含個資。"""
    client, path, _ = vendor_api
    company_id = path.rsplit("/", 1)[1]
    body = {"items": [contact("示範窗口", "0900-000-123", is_primary=True)]}
    old_id = client.put(path + "/contacts", json=body).json()["items"][0]["id"]
    replaced = client.put(path + "/contacts", json=body)
    assert replaced.status_code == 200
    new_id = replaced.json()["items"][0]["id"]
    assert new_id != old_id
    logs = audit_rows(db_session, company_id, "company.contacts_updated")
    assert len(logs) == 2
    assert logs[1].before != logs[1].after
    assert any("已移除" in line for line in logs[1].before["contacts"])
    assert any("新窗口" in line for line in logs[1].after["contacts"])
    assert "0900-000-123" not in str(logs[1].before) + str(logs[1].after)


def test_masked_collisions_never_break_a_valid_replacement(
    vendor_api, db_session
):
    """兩位遮罩後完全相同的窗口，各種替換都要成功且每次都有紀錄。"""
    client, path, _ = vendor_api
    company_id = path.rsplit("/", 1)[1]
    same = {"title": "經理"}
    first = client.put(
        path + "/contacts",
        json={
            "items": [
                contact("示範窗口", "0900-111-789", is_primary=True, **same),
                contact("示範窗口", "0900-222-789", **same),
            ]
        },
    ).json()["items"]
    steps = [
        # 兩位都不帶 id 重送（全部刪舊建新）。
        [
            contact("示範窗口", "0900-111-789", is_primary=True, **same),
            contact("示範窗口", "0900-222-789", **same),
        ],
        # 只換掉第二位的中間碼且不帶 id。
        [
            contact("示範窗口", "0900-111-789", is_primary=True, **same),
            contact("示範窗口", "0900-333-789", **same),
        ],
    ]
    expected = 1
    assert first
    for items in steps:
        response = client.put(path + "/contacts", json={"items": items})
        assert response.status_code == 200, response.text
        expected += 1
        logs = audit_rows(db_session, company_id, "company.contacts_updated")
        assert len(logs) == expected
        assert logs[-1].before != logs[-1].after
        assert "0900-333-789" not in str(logs[-1].after)
