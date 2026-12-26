"""Admin audit query contract and stable cursor regression checks."""

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.models import AuditLog
from tests.db.conftest import create_root_user_with_company


def test_frontend_query_and_response_match_contract(db_session, make_client):
    """RG-M22: the frontend's .000Z request reads a real audit row."""
    contract = json.loads(
        (
            Path(__file__).parents[3]
            / "frontend/src/admin/audit-log/fixtures"
            / "audit-log-contract.json"
        ).read_text(encoding="utf-8")
    )
    query = contract["query"]
    assert query["from"].endswith(".000Z")
    assert query["to"].endswith(".000Z")

    admin = create_root_user_with_company(db_session, "AUD412F")
    admin.is_admin = True
    db_session.flush()
    _, token = create_session(db_session, admin)
    row = AuditLog(
        id=UUID(int=2),
        created_at=datetime(2026, 10, 10, 8, 30, tzinfo=UTC),
        created_by=admin.id,
        actor_snapshot="管理者．Company for AUD412F",
        project_id=UUID(query["project_id"]),
        event_type=query["event_type"],
        entity_type="project_zone",
        entity_id=UUID(int=100),
        before=None,
        after={"name": "一樓"},
    )
    db_session.add(row)
    db_session.commit()

    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    response = client.get(
        "/api/v1/audit-logs",
        params={**query, "actor_id": str(admin.id)},
    )
    assert response.status_code == 200
    page = response.json()
    assert sorted(page) == contract["audit_page_keys"]
    assert page["next_cursor"] is None
    assert len(page["items"]) == 1
    item = page["items"][0]
    assert sorted(item) == contract["audit_entry_keys"]
    assert item == {
        "id": str(row.id),
        "created_at": "2026-10-10T08:30:00Z",
        "created_by": str(admin.id),
        "actor_snapshot": row.actor_snapshot,
        "project_id": query["project_id"],
        "event_type": query["event_type"],
        "entity_type": "project_zone",
        "entity_id": str(row.entity_id),
        "before": None,
        "after": {"name": "一樓"},
    }


def test_admin_query_filters_and_descending_cursor(db_session, make_client):
    admin = create_root_user_with_company(db_session, "AUD412A")
    admin.is_admin = True
    db_session.flush()
    other = create_root_user_with_company(db_session, "AUD412B")
    _, token = create_session(db_session, admin)
    project = UUID(int=412)
    another_project = UUID(int=413)
    moment = datetime(2026, 10, 10, 8, 30, tzinfo=UTC)
    rows = [
        (1, project, admin.id, "project_zone.created", moment),
        (2, project, admin.id, "project_zone.created", moment),
        (3, project, admin.id, "project_zone.created", moment),
        (4, another_project, admin.id, "project_zone.created", moment),
        (5, None, admin.id, "role.created", moment),
        (6, project, other.id, "project_zone.created", moment),
        (
            7,
            project,
            admin.id,
            "project_zone.created",
            moment - timedelta(days=1),
        ),
        (8, project, admin.id, "inspection_task.deleted", moment),
        (
            9,
            project,
            admin.id,
            "project_zone.created",
            moment + timedelta(days=1),
        ),
        (
            10,
            project,
            admin.id,
            "project_zone.created",
            moment + timedelta(days=2),
        ),
    ]
    for number, project_id, actor_id, event_type, created_at in rows:
        db_session.add(
            AuditLog(
                id=UUID(int=number),
                created_at=created_at,
                created_by=actor_id,
                actor_snapshot="稽核操作者",
                project_id=project_id,
                event_type=event_type,
                entity_type=event_type.split(".")[0],
                entity_id=UUID(int=number),
            )
        )
    db_session.commit()

    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    query = {
        "project_id": str(project),
        "actor_id": str(admin.id),
        "event_type": "project_zone.created",
        "from": moment.isoformat(),
        "to": (moment + timedelta(days=1)).isoformat(),
        "limit": 2,
    }
    first = client.get("/api/v1/audit-logs", params=query)
    assert first.status_code == 200
    assert [row["id"] for row in first.json()["items"]] == [
        str(UUID(int=3)),
        str(UUID(int=2)),
    ]
    assert first.json()["items"][0]["project_id"] == str(project)
    assert first.json()["next_cursor"]
    second = client.get(
        "/api/v1/audit-logs",
        params={**query, "cursor": first.json()["next_cursor"]},
    )
    assert second.status_code == 200
    assert [row["id"] for row in second.json()["items"]] == [str(UUID(int=1))]
    assert second.json()["next_cursor"] is None
    unfiltered = client.get("/api/v1/audit-logs", params={"limit": 100})
    assert unfiltered.status_code == 200
    assert {row["id"] for row in unfiltered.json()["items"]} == {
        str(UUID(int=number)) for number in range(1, 11)
    }
    assert any(
        row["id"] == str(UUID(int=5)) and row["project_id"] is None
        for row in unfiltered.json()["items"]
    )
    missing = client.get(
        "/api/v1/audit-logs", params={"project_id": str(UUID(int=999))}
    )
    assert missing.status_code == 200
    assert missing.json() == {"items": [], "next_cursor": None}
    assert db_session.query(AuditLog).count() == len(rows)


def test_admin_can_read_historical_system_role_assignment_event(
    db_session, make_client
):
    admin = create_root_user_with_company(db_session, "AUD579H")
    admin.is_admin = True
    db_session.flush()
    _, token = create_session(db_session, admin)
    row = AuditLog(
        id=UUID(int=579),
        created_at=datetime(2026, 10, 10, 8, 30, tzinfo=UTC),
        created_by=admin.id,
        actor_snapshot="歷史稽核操作者",
        event_type="system_role_assignment.created",
        entity_type="system_role_assignment",
        entity_id=UUID(int=580),
        after={"role_code": "template_admin"},
    )
    db_session.add(row)
    db_session.commit()

    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    response = client.get(
        "/api/v1/audit-logs",
        params={"event_type": row.event_type},
    )

    assert response.status_code == 200
    assert response.json()["items"] == [
        {
            "id": str(row.id),
            "created_at": "2026-10-10T08:30:00Z",
            "created_by": str(admin.id),
            "actor_snapshot": row.actor_snapshot,
            "project_id": None,
            "event_type": "system_role_assignment.created",
            "entity_type": "system_role_assignment",
            "entity_id": str(row.entity_id),
            "before": None,
            "after": {"role_code": "template_admin"},
        }
    ]


def test_audit_query_authentication_and_validation(db_session, make_client):
    admin = create_root_user_with_company(db_session, "AUD412C")
    admin.is_admin = True
    db_session.flush()
    member = create_root_user_with_company(db_session, "AUD412D")
    _, member_token = create_session(db_session, member)
    _, admin_token = create_session(db_session, admin)
    db_session.commit()
    client = make_client()
    assert client.get("/api/v1/audit-logs").status_code == 401
    client.cookies.set(SESSION_COOKIE_NAME, member_token)
    assert client.get("/api/v1/audit-logs").status_code == 403
    client.cookies.set(SESSION_COOKIE_NAME, admin_token)
    invalid = [
        {"project_id": "bad"},
        {"actor_id": "bad"},
        {"cursor": "bad"},
        {"limit": 0},
        {"limit": 101},
        {"event_type": "bad event"},
        {"from": "123"},
        {"from": "2026-10-10T10:00:00+08:00"},
        {"from": "2026-10-11T00:00:00Z", "to": "2026-10-10T00:00:00Z"},
    ]
    for params in invalid:
        response = client.get("/api/v1/audit-logs", params=params)
        assert response.status_code == 422, params
        assert response.json()["error"]["code"] == (
            "request.validation_failed"
        )


def test_admin_operator_summary_filters_cursor_and_preserves_audit_rows(
    db_session, make_client
):
    admin = create_root_user_with_company(db_session, "AUD1132ADM")
    admin.is_admin = True
    first_actor = create_root_user_with_company(db_session, "AUD1132A")
    inactive_actor = create_root_user_with_company(db_session, "AUD1132B")
    inactive_actor.is_active = False
    deleted_actor = create_root_user_with_company(db_session, "AUD1132D")
    deleted_actor.is_active = False
    deleted_actor.username = f"deleted-{deleted_actor.id.hex[:24]}"
    deleted_actor.name_zh = "已刪除人員"
    deleted_actor.deleted_at = datetime(2026, 10, 10, tzinfo=UTC)
    db_session.flush()
    _, token = create_session(db_session, admin)
    db_session.commit()
    moment = datetime(2026, 10, 10, 8, 30, tzinfo=UTC)
    project_id = UUID(int=1132)
    rows = [
        (UUID(int=113201), first_actor, moment, "甲較早快照", project_id),
        (UUID(int=113202), first_actor, moment, "甲最新快照", project_id),
        (UUID(int=113203), inactive_actor, moment, "乙快照", project_id),
        (
            UUID(int=113204),
            first_actor,
            moment,
            "其他事件",
            UUID(int=1133),
        ),
        (
            UUID(int=113205),
            deleted_actor,
            moment,
            "已刪除操作者快照",
            UUID(int=1133),
        ),
    ]
    for row_id, actor, created_at, actor_snapshot, row_project_id in rows:
        db_session.add(
            AuditLog(
                id=row_id,
                created_at=created_at,
                created_by=actor.id,
                actor_snapshot=actor_snapshot,
                project_id=row_project_id,
                event_type="project_zone.created",
                entity_type="project_zone",
                entity_id=UUID(int=row_id.int + 100),
                before=None,
                after={"name": "測試分區"},
            )
        )
    db_session.commit()
    initial_rows = [
        (row.id, row.created_by, row.actor_snapshot, row.project_id)
        for row in db_session.query(AuditLog).order_by(AuditLog.id)
    ]

    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    query = {
        "project_id": str(project_id),
        "from": "2026-10-10T08:00:00Z",
        "to": "2026-10-10T09:00:00Z",
        "event_type": "project_zone.created",
        "limit": 1,
    }
    first_page = client.get("/api/v1/audit-logs/operators", params=query)
    assert first_page.status_code == 200
    first_payload = first_page.json()
    assert set(first_payload) == {"items", "next_cursor"}
    assert len(first_payload["items"]) == 1
    assert first_payload["next_cursor"]

    second_page = client.get(
        "/api/v1/audit-logs/operators",
        params={**query, "cursor": first_payload["next_cursor"]},
    )
    assert second_page.status_code == 200
    assert second_page.json()["next_cursor"] is None, second_page.json()
    summaries = first_payload["items"] + second_page.json()["items"]
    expected_actor_ids = sorted(
        [first_actor.id, inactive_actor.id], reverse=True
    )
    assert [UUID(row["actor_id"]) for row in summaries] == expected_actor_ids
    by_actor = {UUID(row["actor_id"]): row for row in summaries}
    assert by_actor[first_actor.id] == {
        "actor_id": str(first_actor.id),
        "actor_snapshot": "甲最新快照",
        "username": first_actor.username,
        "is_deleted": False,
        "count": 2,
        "last_at": "2026-10-10T08:30:00Z",
    }
    assert by_actor[inactive_actor.id]["username"] == inactive_actor.username
    assert by_actor[inactive_actor.id]["is_deleted"] is False
    assert by_actor[inactive_actor.id]["count"] == 1

    for summary in summaries:
        detail = client.get(
            "/api/v1/audit-logs",
            params={
                **query,
                "limit": 100,
                "actor_id": summary["actor_id"],
            },
        )
        assert detail.status_code == 200
        assert summary["count"] == len(detail.json()["items"])

    deleted_page = client.get(
        "/api/v1/audit-logs/operators",
        params={"actor_id": str(deleted_actor.id)},
    )
    assert deleted_page.status_code == 200
    assert deleted_page.json()["items"] == [
        {
            "actor_id": str(deleted_actor.id),
            "actor_snapshot": "已刪除操作者快照",
            "username": None,
            "is_deleted": True,
            "count": 1,
            "last_at": "2026-10-10T08:30:00Z",
        }
    ]

    db_session.expire_all()
    final_rows = [
        (row.id, row.created_by, row.actor_snapshot, row.project_id)
        for row in db_session.query(AuditLog).order_by(AuditLog.id)
    ]
    assert final_rows == initial_rows


def test_operator_summary_is_admin_only_and_get_only(db_session, make_client):
    admin = create_root_user_with_company(db_session, "AUD1132AUTH")
    admin.is_admin = True
    member = create_root_user_with_company(db_session, "AUD1132MEM")
    db_session.flush()
    _, admin_token = create_session(db_session, admin)
    _, member_token = create_session(db_session, member)
    db_session.commit()
    client = make_client()

    assert client.get("/api/v1/audit-logs/operators").status_code == 401
    client.cookies.set(SESSION_COOKIE_NAME, member_token)
    assert client.get("/api/v1/audit-logs/operators").status_code == 403
    client.cookies.set(SESSION_COOKIE_NAME, admin_token)
    response = client.get("/api/v1/audit-logs/operators")
    assert response.status_code == 200
    assert response.json() == {"items": [], "next_cursor": None}
    assert client.post("/api/v1/audit-logs/operators").status_code == 405


def _contract() -> dict:
    return json.loads(
        (
            Path(__file__).parents[3]
            / "frontend/src/admin/audit-log/fixtures"
            / "audit-log-contract.json"
        ).read_text(encoding="utf-8")
    )


def test_operator_summary_response_matches_contract(db_session, make_client):
    """RG-M22: operators keys come from the fixture the frontend shares."""
    contract = _contract()
    admin = create_root_user_with_company(db_session, "AUD1132C")
    admin.is_admin = True
    db_session.flush()
    _, token = create_session(db_session, admin)
    db_session.add(
        AuditLog(
            id=UUID(int=113290),
            created_at=datetime(2026, 10, 10, 8, 30, tzinfo=UTC),
            created_by=admin.id,
            actor_snapshot="管理者快照",
            event_type="project_zone.created",
            entity_type="project_zone",
            entity_id=UUID(int=113291),
        )
    )
    db_session.commit()

    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    response = client.get("/api/v1/audit-logs/operators")

    assert response.status_code == 200
    page = response.json()
    assert sorted(page) == contract["operator_page_keys"]
    assert len(page["items"]) == 1
    assert sorted(page["items"][0]) == contract["operator_item_keys"]


def test_operator_summary_applies_time_and_event_type_filters(
    db_session, make_client
):
    """from 含、to 不含；其他事件類型與範圍外的紀錄不計入也不出現。"""
    admin = create_root_user_with_company(db_session, "AUD1132TIME")
    admin.is_admin = True
    inside = create_root_user_with_company(db_session, "AUD1132IN")
    outside_only = create_root_user_with_company(db_session, "AUD1132OUT")
    db_session.flush()
    _, token = create_session(db_session, admin)
    db_session.commit()
    start = datetime(2026, 10, 10, 0, 0, tzinfo=UTC)
    end = datetime(2026, 10, 11, 0, 0, tzinfo=UTC)
    rows = [
        # (id, actor, created_at, event_type)
        (1, inside, start, "project_zone.created"),  # 起點含
        (2, inside, start + timedelta(hours=5), "project_zone.created"),
        (3, inside, start - timedelta(seconds=1), "project_zone.created"),
        (4, inside, end, "project_zone.created"),  # 迄點不含
        (5, inside, start + timedelta(hours=6), "role.created"),
        (6, outside_only, start - timedelta(days=1), "project_zone.created"),
        (7, outside_only, end, "project_zone.created"),
        (8, outside_only, start + timedelta(hours=1), "role.created"),
    ]
    for number, actor, created_at, event_type in rows:
        db_session.add(
            AuditLog(
                id=UUID(int=113300 + number),
                created_at=created_at,
                created_by=actor.id,
                actor_snapshot=f"快照{number}",
                event_type=event_type,
                entity_type=event_type.split(".")[0],
                entity_id=UUID(int=113400 + number),
            )
        )
    db_session.commit()
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    query = {
        "from": start.isoformat(),
        "to": end.isoformat(),
        "event_type": "project_zone.created",
    }

    response = client.get("/api/v1/audit-logs/operators", params=query)

    assert response.status_code == 200
    items = response.json()["items"]
    assert [UUID(item["actor_id"]) for item in items] == [inside.id]
    assert items[0]["count"] == 2
    assert items[0]["actor_snapshot"] == "快照2"
    # 與同篩選的明細清單筆數一致。
    detail = client.get(
        "/api/v1/audit-logs",
        params={**query, "actor_id": str(inside.id), "limit": 100},
    )
    assert len(detail.json()["items"]) == items[0]["count"]
    # 只有範圍外／其他事件的人完全不出現。
    assert str(outside_only.id) not in {
        item["actor_id"]
        for item in client.get(
            "/api/v1/audit-logs/operators", params=query
        ).json()["items"]
    }


def test_operator_summary_validation_matches_detail_contract(
    db_session, make_client
):
    admin = create_root_user_with_company(db_session, "AUD1132VAL")
    admin.is_admin = True
    db_session.flush()
    _, token = create_session(db_session, admin)
    db_session.commit()
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    invalid = [
        {"project_id": "bad"},
        {"actor_id": "bad"},
        {"cursor": "bad"},
        {"limit": 0},
        {"limit": 101},
        {"event_type": "bad event"},
        {"from": "123"},
        {"from": "2026-10-10T10:00:00+08:00"},
        {"from": "2026-10-11T00:00:00Z", "to": "2026-10-10T00:00:00Z"},
    ]
    for params in invalid:
        response = client.get("/api/v1/audit-logs/operators", params=params)
        assert response.status_code == 422, params
        assert response.json()["error"]["code"] == (
            "request.validation_failed"
        )
        # 明細端點對同一組壞參數的回應必須相同。
        detail = client.get("/api/v1/audit-logs", params=params)
        assert detail.status_code == 422, params


def test_event_catalog_matches_frontend_label_contract():
    """RG-M22: 前端白話標籤測試依這份清單；新增事件要同步更新契約。"""
    import app.main  # noqa: F401  確保所有模組的事件都已登記
    from app.services import audit

    assert sorted(audit._EVENT_CATALOG) == _contract()["event_types"]


def test_retired_plan_date_event_keeps_its_historical_payload(
    db_session, make_client
):
    """SHT-AC50：已停用事件仍可篩選，保留原始日期前後值與定義。"""
    from app.models import Project
    from app.services import audit

    event_type = "inspection_plan.completion_date_changed"
    definition = audit._EVENT_CATALOG[event_type]
    assert definition.entity_type == "inspection_plan"
    assert (
        definition.fields
        == definition.nullable_fields
        == {"planned_completion_date"}
    )
    assert definition.project_scoped
    admin = create_root_user_with_company(db_session, "DEMO-AUD-HISTORY")
    admin.is_admin = True
    db_session.flush()
    _, token = create_session(db_session, admin)
    project = Project(
        project_code="DEMO-AUD-HISTORY",
        name="DEMO 歷史專案",
        client_name="示範公司",
        site_location="DEMO",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(project)
    db_session.flush()
    row = AuditLog(
        created_at=datetime(2026, 10, 10, 8, 30, tzinfo=UTC),
        created_by=admin.id,
        actor_snapshot="DEMO 歷史操作者",
        project_id=project.id,
        event_type=event_type,
        entity_type="inspection_plan",
        entity_id=UUID(int=1303),
        before={"planned_completion_date": None},
        after={"planned_completion_date": "2026-10-12"},
    )
    db_session.add(row)
    db_session.commit()
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    response = client.get(
        "/api/v1/audit-logs", params={"event_type": event_type}
    )
    assert response.status_code == 200, response.text
    items = response.json()["items"]
    assert len(items) == 1
    assert items[0]["event_type"] == event_type
    assert items[0]["project_id"] == str(project.id)
    assert items[0]["before"] == row.before
    assert items[0]["after"] == row.after
