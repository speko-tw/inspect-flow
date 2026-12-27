"""查驗單的狀態與動作（SHT-R41～R58、AC40～AC55）。

表驅動：每個「單狀態 × 角色 × 動作」，`allowed_actions` 給了按鈕，端點就
真的做得到；沒給，端點就拒絕（403／409／404）。其餘測試逐項驗證刪除的
紀錄判斷、修改與版本衝突、改派與派出、作廢與報告接點、恢復、更正基本資料。
"""

from datetime import date, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.db.clock import utc_now
from app.models import (
    AuditLog,
    InspectionTask,
    ResultDraft,
    TaskCorrection,
)
from app.schemas import inspection_sheet as wire
from app.services import sheet_report_hooks as hooks
from tests.api.test_inspection_planning_api import _planning_world
from tests.api.wire_time_guard import guard_clients
from tests.fixed_roles import set_member_role
from tests.sheet_fixtures import make_sheet_task

ROLES = ("viewer", "inspector", "engineer", "manager")


@pytest.fixture
def world(db_session, make_client):
    return guard_clients(_planning_world(db_session, make_client))


def _as(db, world, role):
    """把 field_two 這個成員設成指定的固定角色並回傳它的客戶端。"""
    set_member_role(
        db,
        project_id=world["project"].id,
        user_id=world["field_user_two"].id,
        role=role,
    )
    return world["field_two"]


def _task(db, world, status, **fields):
    admin = world["admin_user"]
    fields.setdefault("assignee_id", world["field_user"].id)
    task = make_sheet_task(
        project_id=world["project"].id,
        name=f"DEMO 動作 {uuid4().hex[:6]}",
        name_key=f"demo-{uuid4().hex}",
        status=status,
        created_by=admin.id,
        updated_by=admin.id,
        **fields,
    )
    if status != "DRAFT":
        task.dispatched_at = utc_now()
    if status in ("COMPLETED",):
        task.started_at = task.completed_at = utc_now()
        task.started_by = task.completed_by = world["field_user"].id
        task.inspection_date = date(2026, 12, 20)
    db.add(task)
    db.commit()
    return str(task.id)


def _record(db, world, task_id):
    """加一筆更正，代表「這張單已有紀錄」。"""
    admin = world["admin_user"]
    db.add(
        TaskCorrection(
            project_id=world["project"].id,
            task_id=UUID(task_id),
            target_type="TASK_META",
            target_id=UUID(task_id),
            before={"name": "a"},
            after={"name": "b"},
            reason="DEMO",
            corrected_by_snapshot={"name_zh": "DEMO"},
            is_original_inspector=False,
            created_by=admin.id,
            updated_by=admin.id,
        )
    )
    db.commit()


# (狀態, 作廢前狀態, 有紀錄)
SCENARIOS = {
    "draft": ("DRAFT", None, False),
    "pending": ("PENDING", None, False),
    "running": ("IN_PROGRESS", None, False),
    "running_record": ("IN_PROGRESS", None, True),
    "completed": ("COMPLETED", None, True),
    "void_pending": ("CANCELLED", "PENDING", False),
    "void_running": ("CANCELLED", "IN_PROGRESS", False),
    "void_completed": ("CANCELLED", "COMPLETED", True),
}

CALLS = {
    "delete": lambda c, t, w: c.delete(f"/api/v1/inspection-tasks/{t}"),
    "cancel": lambda c, t, w: c.post(
        f"/api/v1/inspection-tasks/{t}:cancel", json={"reason": "DEMO"}
    ),
    "restore": lambda c, t, w: c.post(f"/api/v1/inspection-tasks/{t}:restore"),
    "assign": lambda c, t, w: c.post(
        f"/api/v1/inspection-tasks/{t}:assign",
        json={"assignee_id": str(w["field_user"].id)},
    ),
    "dispatch": lambda c, t, w: c.post(
        f"/api/v1/inspection-tasks/{t}:dispatch"
    ),
    "edit": lambda c, t, w: c.patch(
        f"/api/v1/inspection-tasks/{t}",
        json={"expected_row_version": 1, "name": "DEMO 改名"},
    ),
    "correct_basics": lambda c, t, w: c.post(
        f"/api/v1/inspection-tasks/{t}:correct-basics",
        json={
            "expected_row_version": 1,
            "reason": "DEMO",
            "changes": {"name": "DEMO 更正"},
        },
    ),
}


@pytest.mark.parametrize("scenario", SCENARIOS)
def test_allowed_actions_match_what_the_endpoints_really_do(
    db_session, world, scenario
):
    """SHT-AC42、AC54：按鈕與端點用同一個判斷，逐角色逐動作對照。"""
    status, cancelled_from, has_record = SCENARIOS[scenario]
    for role in (*ROLES, "admin"):
        client = (
            world["admin"] if role == "admin" else _as(db_session, world, role)
        )
        for action, call in CALLS.items():
            extra = {}
            if status == "CANCELLED":
                extra = {
                    "cancelled_from_status": cancelled_from,
                    "cancellation_reason": "DEMO",
                }
            task_id = _task(db_session, world, status, **extra)
            if has_record:
                _record(db_session, world, task_id)
            shown = client.get(f"/api/v1/inspection-tasks/{task_id}")
            if shown.status_code == 404:
                # 草稿單對工程師以下不存在（SHT-R58）；端點也一樣。
                assert status == "DRAFT" and role in ("viewer", "inspector")
                assert call(client, task_id, world).status_code in (403, 404)
                continue
            allowed = (
                shown.status_code == 200
                and action in (shown.json()["allowed_actions"])
            )
            result = call(client, task_id, world)
            if allowed:
                assert result.status_code in (200, 204), (
                    scenario,
                    role,
                    action,
                    result.text,
                )
            else:
                assert result.status_code in (403, 404, 409, 422), (
                    scenario,
                    role,
                    action,
                    result.status_code,
                )
                assert result.status_code != 422 or action == "dispatch"


def _sheet(client, task_id):
    response = client.get(f"/api/v1/inspection-tasks/{task_id}")
    assert response.status_code == 200, response.text
    return response.json()


def _events(db, task_id, event_type):
    return list(
        db.scalars(
            select(AuditLog)
            .where(
                AuditLog.task_id == UUID(task_id),
                AuditLog.event_type == event_type,
            )
            .order_by(AuditLog.created_at)
        )
    )


def test_delete_counts_every_kind_of_record_and_trusts_only_the_server(
    db_session, world
):
    """SHT-AC41：任一種紀錄就 409，details 數量正確；只按過開始的可刪。"""
    manager = _as(db_session, world, "manager")
    started = _task(db_session, world, "IN_PROGRESS")
    assert (
        manager.delete(f"/api/v1/inspection-tasks/{started}").status_code
        == 204
    )
    assert db_session.get(InspectionTask, UUID(started)) is None
    deleted = _events(db_session, started, "inspection_task.deleted")
    assert deleted[0].before["via"] == "delete"
    assert deleted[0].before["status"] == "IN_PROGRESS"
    # 暫存草稿也算紀錄，而且回應說明會清掉幾項。
    drafted = _task(db_session, world, "IN_PROGRESS")
    for _ in range(2):
        db_session.add(
            ResultDraft(
                project_id=world["project"].id,
                task_id=UUID(drafted),
                source_point_id=uuid4(),
                comment="DEMO",
                measurements=[],
                saved_by=world["field_user"].id,
                saved_by_snapshot={"name_zh": "DEMO"},
                created_by=world["field_user"].id,
                updated_by=world["field_user"].id,
            )
        )
    db_session.commit()
    refused = manager.delete(f"/api/v1/inspection-tasks/{drafted}")
    assert refused.status_code == 409
    assert refused.json()["error"]["code"] == "inspection_task.has_record"
    assert refused.json()["error"]["details"] == {
        "results": 0,
        "drafts": 2,
        "photos": 0,
        "deficiencies": 0,
        "corrections": 0,
    }
    corrected = _task(db_session, world, "PENDING")
    _record(db_session, world, corrected)
    refused = manager.delete(f"/api/v1/inspection-tasks/{corrected}")
    assert refused.json()["error"]["details"]["corrections"] == 1
    assert db_session.get(InspectionTask, UUID(drafted)) is not None


def test_discarding_the_draft_makes_the_sheet_deletable_again(
    db_session, make_client
):
    """丟棄暫存草稿後，這張進行中的單回到「沒有紀錄」，經理可刪。"""
    from tests.api.test_results_write import _result_world

    world = guard_clients(_result_world(db_session, make_client))
    task_id = world["task_id"]
    point = world["points"][0].source_point_id
    saved = world["field"].put(
        f"/api/v1/inspection-tasks/{task_id}/result-drafts/{point}",
        json={"expected_version": None, "comment": "DEMO"},
    )
    assert saved.status_code == 201, saved.text
    blocked = world["admin"].delete(f"/api/v1/inspection-tasks/{task_id}")
    assert blocked.status_code == 409
    assert blocked.json()["error"]["details"]["drafts"] == 1
    version = saved.json()["version"]
    dropped = world["field"].request(
        "DELETE",
        f"/api/v1/inspection-tasks/{task_id}/result-drafts/{point}",
        json={"expected_version": version},
    )
    assert dropped.status_code == 204, dropped.text
    deleted = world["admin"].delete(f"/api/v1/inspection-tasks/{task_id}")
    assert deleted.status_code == 204, deleted.text


def test_patch_follows_the_field_table_and_bumps_the_version(
    db_session, world
):
    """SHT-AC52：可改欄位依狀態與類型；成功才加一，沒變動不加。"""
    manager = _as(db_session, world, "engineer")
    task_id = _task(db_session, world, "PENDING")
    path = f"/api/v1/inspection-tasks/{task_id}"
    changed = manager.patch(
        path,
        json={
            "expected_row_version": 1,
            "name": "  DEMO 新名稱  ",
            "phase": "DURING",
            "due_date": "2026-12-31",
            "location_text": "  東側  ",
            "system": {"name": "DEMO 系統"},
        },
    )
    assert changed.status_code == 200, changed.text
    sheet = wire.Sheet.model_validate(changed.json())
    assert sheet.name == "DEMO 新名稱" and sheet.row_version == 2
    assert sheet.location_text == "東側"
    same = manager.patch(
        path, json={"expected_row_version": 2, "name": "DEMO 新名稱"}
    )
    assert same.status_code == 200 and same.json()["row_version"] == 2
    events = _events(db_session, task_id, "inspection_task.updated")
    assert len(events) == 1
    assert events[0].before["name"] != events[0].after["name"]
    # 進料專用欄位只給進料單；name 與 system 不可清空。
    intake_only = manager.patch(
        path, json={"expected_row_version": 2, "delivery_no": "D-1"}
    )
    assert intake_only.status_code == 422
    assert intake_only.json()["error"]["fields"] == [
        {"path": "/delivery_no", "code": "field.invalid"}
    ]
    cleared = manager.patch(
        path, json={"expected_row_version": 2, "name": None}
    )
    assert cleared.status_code == 422
    # 數量與單位要一起設。
    intake = _task(db_session, world, "PENDING", inspection_type="INTAKE")
    half = manager.patch(
        f"/api/v1/inspection-tasks/{intake}",
        json={"expected_row_version": 1, "received_qty": "5"},
    )
    assert half.status_code == 422
    assert half.json()["error"]["code"] == "inspection_task.qty_invalid"
    both = manager.patch(
        f"/api/v1/inspection-tasks/{intake}",
        json={
            "expected_row_version": 1,
            "received_qty": "5",
            "received_qty_unit": "組",
            "delivery_no": "D-2",
        },
    )
    assert both.status_code == 200, both.text
    assert both.json()["intake"]["received_qty"] == "5"
    # 已完成與已作廢不能 PATCH，已完成提示走更正。
    done = _task(db_session, world, "COMPLETED")
    refused = manager.patch(
        f"/api/v1/inspection-tasks/{done}",
        json={"expected_row_version": 1, "name": "x"},
    )
    assert refused.status_code == 409
    assert refused.json()["error"]["code"] == (
        "inspection_task.invalid_transition"
    )
    # 施工單的位置不能清空。
    zone = (
        world["admin"]
        .post(
            f"/api/v1/projects/{world['project'].id}/zones",
            json={"name": "DEMO 區", "floor": "1F"},
        )
        .json()["id"]
    )
    build = _task(
        db_session,
        world,
        "PENDING",
        inspection_type="BUILD",
        zone_id=UUID(zone),
    )
    no_zone = manager.patch(
        f"/api/v1/inspection-tasks/{build}",
        json={"expected_row_version": 1, "zone_id": None},
    )
    assert no_zone.status_code == 422
    assert no_zone.json()["error"]["code"] == "inspection_task.zone_required"


def test_patch_without_a_version_is_refused_and_never_overwrites(
    db_session, world
):
    """省略或 null 版本不能蓋掉別人剛改的欄位（審查 T9b）：一律 422；
    帶舊版本 409，別人的新值保留。"""
    manager = _as(db_session, world, "engineer")
    intake = _task(db_session, world, "PENDING", inspection_type="INTAKE")
    path = f"/api/v1/inspection-tasks/{intake}"
    first = manager.patch(
        path,
        json={
            "expected_row_version": 1,
            "received_qty": "2",
            "received_qty_unit": "組",
        },
    )
    assert first.status_code == 200, first.text
    for body in (
        {"received_qty": "1", "received_qty_unit": "組"},
        {
            "expected_row_version": None,
            "received_qty": "1",
            "received_qty_unit": "組",
        },
    ):
        refused = manager.patch(path, json=body)
        assert refused.status_code == 422, refused.text
        assert refused.json()["error"]["fields"] == [
            {"path": "/expected_row_version", "code": "field.required"}
        ] or refused.json()["error"]["fields"][0]["path"] == (
            "/expected_row_version"
        )
    stale = manager.patch(
        path,
        json={
            "expected_row_version": 1,
            "received_qty": "1",
            "received_qty_unit": "組",
        },
    )
    assert stale.status_code == 409, stale.text
    assert stale.json()["error"]["code"] == "inspection_task.version_conflict"
    current = manager.get(path).json()
    assert current["intake"]["received_qty"] == "2"
    assert current["row_version"] == 2


def test_version_conflict_returns_the_current_sheet_for_a_one_click_retry(
    db_session, make_client
):
    """現場剛存草稿推進版本：內業拿到目前內容，帶新版重送就成功。"""
    from tests.api.test_results_write import _result_world

    world = guard_clients(_result_world(db_session, make_client))
    task_id = world["task_id"]
    path = f"/api/v1/inspection-tasks/{task_id}"
    stale = world["admin"].get(path).json()["row_version"]
    point = world["points"][0].source_point_id
    world["field"].put(
        f"/api/v1/inspection-tasks/{task_id}/result-drafts/{point}",
        json={"expected_version": None, "comment": "DEMO"},
    )
    conflict = world["admin"].patch(
        path, json={"expected_row_version": stale, "name": "DEMO 改"}
    )
    assert conflict.status_code == 409
    body = conflict.json()
    assert body["error"]["code"] == "inspection_task.version_conflict"
    assert body["error"]["details"]["expected_row_version"] == stale
    assert body["error"]["details"]["current_row_version"] > stale
    current = wire.Sheet.model_validate(body["current"])
    assert (
        current.row_version == body["error"]["details"]["current_row_version"]
    )
    retry = world["admin"].patch(
        path,
        json={"expected_row_version": current.row_version, "name": "DEMO 改"},
    )
    assert retry.status_code == 200, retry.text


def test_assign_and_dispatch_rules(db_session, world):
    """SHT-AC51、R53：清空只限草稿；派出一定要有指派人。"""
    manager = _as(db_session, world, "engineer")
    draft = _task(db_session, world, "DRAFT", assignee_id=None)
    path = f"/api/v1/inspection-tasks/{draft}"
    unassigned = manager.post(path + ":dispatch")
    assert unassigned.status_code == 422
    assert unassigned.json()["error"]["fields"] == [
        {"path": "/assignee_id", "code": "field.required"}
    ]
    dispatched = manager.post(
        path + ":dispatch",
        json={"assignee_id": str(world["field_user"].id)},
    )
    assert dispatched.status_code == 200, dispatched.text
    body = dispatched.json()
    assert body["status"] == "PENDING"
    assert body["assignee"]["id"] == str(world["field_user"].id)
    assert body["row_version"] == 2
    kinds = {
        e.event_type
        for e in db_session.scalars(
            select(AuditLog).where(AuditLog.task_id == UUID(draft))
        )
    }
    assert {"inspection_task.dispatched", "inspection_task.assigned"} <= kinds
    again = manager.post(path + ":dispatch")
    assert again.status_code == 409
    # 已派出後可改派，不可清空。
    other = manager.post(
        path + ":assign",
        json={"assignee_id": str(world["field_user_two"].id)},
    )
    assert other.status_code == 200 and other.json()["row_version"] == 3
    clear = manager.post(path + ":assign", json={"assignee_id": None})
    assert clear.status_code == 409
    empty_draft = _task(db_session, world, "DRAFT")
    cleared = manager.post(
        f"/api/v1/inspection-tasks/{empty_draft}:assign",
        json={"assignee_id": None},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["assignee"] is None
    done = _task(db_session, world, "COMPLETED")
    assert (
        manager.post(
            f"/api/v1/inspection-tasks/{done}:assign",
            json={"assignee_id": str(world["field_user"].id)},
        ).status_code
        == 409
    )


def test_cancel_reason_bounds_and_restore_returns_to_the_earlier_state(
    db_session, world
):
    """SHT-AC43：原因 1～200 字；恢復回作廢前狀態，結果與照片不動。"""
    engineer = _as(db_session, world, "engineer")
    task_id = _task(db_session, world, "IN_PROGRESS")
    path = f"/api/v1/inspection-tasks/{task_id}"
    for reason in ("", "   ", "字" * 201):
        refused = engineer.post(path + ":cancel", json={"reason": reason})
        assert refused.status_code == 422, reason
    draft = _task(db_session, world, "DRAFT")
    not_draft = engineer.post(
        f"/api/v1/inspection-tasks/{draft}:cancel", json={"reason": "DEMO"}
    )
    assert not_draft.status_code == 409
    cancelled = engineer.post(path + ":cancel", json={"reason": " 判錯 "})
    assert cancelled.status_code == 200, cancelled.text
    body = cancelled.json()
    assert body["status"] == "CANCELLED"
    assert body["cancelled"]["reason"] == "判錯"
    assert body["cancelled"]["from_status"] == "IN_PROGRESS"
    assert body["row_version"] == 2
    restored = engineer.post(path + ":restore")
    assert restored.status_code == 200, restored.text
    assert restored.json()["status"] == "IN_PROGRESS"
    assert restored.json()["cancelled"] is None
    assert restored.json()["row_version"] == 3
    assert engineer.post(path + ":restore").status_code == 409


def test_voiding_a_completed_sheet_needs_the_manager(db_session, world):
    task_id = _task(db_session, world, "COMPLETED")
    path = f"/api/v1/inspection-tasks/{task_id}"
    engineer = _as(db_session, world, "engineer")
    assert (
        engineer.post(path + ":cancel", json={"reason": "DEMO"}).status_code
        == 403
    )
    manager = _as(db_session, world, "manager")
    assert (
        manager.post(path + ":cancel", json={"reason": "DEMO"}).status_code
        == 200
    )
    assert (
        _as(db_session, world, "engineer").post(path + ":restore").status_code
        == 403
    )
    assert (
        _as(db_session, world, "manager").post(path + ":restore").status_code
        == 200
    )


def test_correct_basics_keeps_the_old_values_and_needs_a_reason(
    db_session, world
):
    """SHT-AC46：完成後更正基本資料，TASK_META 更正與事件都留舊值。"""
    engineer = _as(db_session, world, "engineer")
    task_id = _task(db_session, world, "COMPLETED", inspection_type="INTAKE")
    path = f"/api/v1/inspection-tasks/{task_id}:correct-basics"
    body = {
        "expected_row_version": 1,
        "reason": "送貨單號抄錯",
        "changes": {"delivery_no": "D-2310", "name": "DEMO 更正後"},
    }
    done = engineer.post(path, json=body)
    assert done.status_code == 200, done.text
    sheet = wire.Sheet.model_validate(done.json())
    assert sheet.row_version == 2 and sheet.name == "DEMO 更正後"
    assert sheet.intake is not None
    assert sheet.intake.delivery_no == "D-2310"
    row = db_session.scalar(
        select(TaskCorrection).where(
            TaskCorrection.task_id == UUID(task_id),
            TaskCorrection.target_type == "TASK_META",
        )
    )
    assert row.reason == "送貨單號抄錯"
    assert row.after["delivery_no"] == "D-2310"
    assert row.before["delivery_no"] is None
    event = _events(db_session, task_id, "inspection_task.basics_corrected")
    assert event[0].after["reason"] == "送貨單號抄錯"
    inspector = _as(db_session, world, "inspector")
    assert (
        inspector.post(
            path, json={**body, "expected_row_version": 2}
        ).status_code
        == 403
    )
    engineer = _as(db_session, world, "engineer")
    for bad, status in (
        ({**body, "expected_row_version": 2, "reason": " "}, 422),
        (
            {
                **body,
                "expected_row_version": 2,
                "changes": {"delivery_no": "D-2310"},
            },
            422,
        ),
        (
            {
                **body,
                "expected_row_version": 2,
                "changes": {
                    "inspection_date": (
                        date.today() + timedelta(days=3)
                    ).isoformat()
                },
            },
            422,
        ),
        ({**body, "expected_row_version": 1}, 409),
    ):
        refused = engineer.post(path, json=bad)
        assert refused.status_code == status, refused.text
    unchanged = engineer.post(
        path,
        json={
            **body,
            "expected_row_version": 2,
            "changes": {"delivery_no": "D-2310"},
        },
    )
    assert unchanged.json()["error"]["code"] == (
        "inspection_task.correction_unchanged"
    )
    not_intake = _task(db_session, world, "COMPLETED")
    refused = engineer.post(
        f"/api/v1/inspection-tasks/{not_intake}:correct-basics",
        json={
            "expected_row_version": 1,
            "reason": "DEMO",
            "changes": {"delivery_no": "D-1"},
        },
    )
    assert refused.status_code == 422
    open_sheet = _task(db_session, world, "PENDING")
    assert (
        engineer.post(
            f"/api/v1/inspection-tasks/{open_sheet}:correct-basics",
            json=body,
        ).status_code
        == 409
    )
    # 同一天的更正日期可以。
    day = engineer.post(
        path,
        json={
            "expected_row_version": 2,
            "reason": "DEMO",
            "changes": {"inspection_date": "2026-12-21"},
        },
    )
    assert day.status_code == 200, day.text


class _FakeReports:
    """報告線 B3 還沒合併前的測試替身：記下呼叫順序。"""

    def __init__(self, refs, calls):
        self.refs, self.calls = refs, calls

    def install(self, monkeypatch):
        monkeypatch.setattr(
            hooks,
            "lock_open_reports_for_task",
            lambda db, task_id: self.calls.append("lock_reports") or [],
        )
        monkeypatch.setattr(
            hooks,
            "report_refs_for_tasks",
            lambda db, ids, include_unissued: (
                self.calls.append(f"refs:{include_unissued}")
                or {UUID(str(i)): self.refs for i in ids}
            ),
        )

        def detach(db, task_id, report_ids, actor):
            self.calls.append("detach")

        monkeypatch.setattr(hooks, "detach_task_from_open_reports", detach)


def test_cancel_calls_the_report_line_in_lock_order(
    db_session, world, monkeypatch
):
    """報告先鎖、再鎖單、最後移出；守門用 include_unissued=True。"""
    from app.services import inspection_sheets_actions as service

    calls: list[str] = []
    real_lock = service.lock_rows

    def lock(db, model, ids, **kwargs):
        if model is InspectionTask:
            calls.append("lock_task")
        return real_lock(db, model, ids, **kwargs)

    monkeypatch.setattr(service, "lock_rows", lock)
    refs = [{"id": uuid4(), "number": "R-1", "state": "DRAFT"}]
    _FakeReports(refs, calls).install(monkeypatch)
    manager = _as(db_session, world, "manager")
    task_id = _task(db_session, world, "COMPLETED")
    done = manager.post(
        f"/api/v1/inspection-tasks/{task_id}:cancel", json={"reason": "DEMO"}
    )
    assert done.status_code == 200, done.text
    assert calls == ["lock_reports", "lock_task", "refs:True", "detach"]


def test_issued_report_blocks_the_void_with_its_number(
    db_session, world, monkeypatch
):
    calls: list[str] = []
    issued = {"id": uuid4(), "number": "R-9", "state": "ISSUED"}
    _FakeReports([issued], calls).install(monkeypatch)
    manager = _as(db_session, world, "manager")
    task_id = _task(db_session, world, "COMPLETED")
    refused = manager.post(
        f"/api/v1/inspection-tasks/{task_id}:cancel", json={"reason": "DEMO"}
    )
    assert refused.status_code == 409
    error = refused.json()["error"]
    assert error["code"] == "inspection_task.in_issued_report"
    assert error["details"] == {
        "report_id": str(issued["id"]),
        "report_number": "R-9",
    }
    assert "detach" not in calls
    db_session.expire_all()
    assert db_session.get(InspectionTask, UUID(task_id)).status == "COMPLETED"


def test_a_sheet_in_an_open_report_is_never_voided_silently(db_session, world):
    """B3 合併前移出做不到：一律 409，單不變，也不留下事件（報告線接點）。"""
    from app.models import (
        Project,
        Report,
        ReportSelection,
        TaskInspectionItem,
    )
    from app.services.report_state import create_draft
    from tests.services.test_report_selection import _world as report_world

    actor = world["admin_user"]
    data = report_world(db_session, actor)
    db_session.commit()
    task = data["task"]
    task.status = "IN_PROGRESS"
    task.completed_at = None
    task.completed_by = None
    db_session.add(
        ReportSelection(
            report_id=data["report"].id,
            source_record_id=data["task_item"].id,
            selection_type="inspection_item",
            selected=True,
            display_order=0,
            created_by=actor.id,
            updated_by=actor.id,
        )
    )
    db_session.commit()
    assert db_session.get(Report, data["report"].id).status == "DRAFT"
    assert db_session.get(TaskInspectionItem, data["task_item"].id)
    assert db_session.get(Project, data["project"].id)
    assert create_draft
    response = world["admin"].post(
        f"/api/v1/inspection-tasks/{task.id}:cancel",
        json={"reason": "DEMO"},
    )
    assert response.status_code == 409, response.text
    assert response.json()["error"]["code"] == (
        "inspection_task.in_issued_report"
    )
    assert response.json()["error"]["details"]["state"] == "DRAFT"
    db_session.expire_all()
    assert db_session.get(InspectionTask, task.id).status == "IN_PROGRESS"
    assert _events(db_session, str(task.id), "inspection_task.cancelled") == []


def _extras(db, world):
    """表驅動測試要用的真實批次與分區（同專案）。"""
    from app.models import InspectionBatch, ProjectZone

    audit = {
        "created_by": world["admin_user"].id,
        "updated_by": world["admin_user"].id,
    }
    batch = InspectionBatch(
        project_id=world["project"].id, name="DEMO 批", **audit
    )
    zone = ProjectZone(
        project_id=world["project"].id,
        name="DEMO 表驅動區",
        name_key="demo-table-zone",
        **audit,
    )
    db.add_all([batch, zone])
    db.commit()
    return str(batch.id), str(zone.id)


# (名稱, 單類型, 一次修改的內容, 稽核 after 應有的欄位)
_FIELD_CASES = [
    ("name", "TEST", {"name": "DEMO 新名"}, {"name"}),
    ("system_name", "TEST", {"system": {"name": "DEMO 另一系統"}}, {"system"}),
    (
        "system_code_only",
        "TEST",
        {"system": {"name": "DEMO 系統", "code": "S-1"}},
        {"system"},
    ),
    ("phase", "TEST", {"phase": "AFTER"}, {"phase"}),
    ("due_date", "TEST", {"due_date": "2027-01-05"}, {"due_date"}),
    (
        "location_text",
        "TEST",
        {"location_text": "DEMO 東側"},
        {"location_text"},
    ),
    ("batch_id", "TEST", {"batch_id": "{batch}"}, {"batch_id"}),
    ("zone_id", "TEST", {"zone_id": "{zone}"}, {"zone_id"}),
    ("medium", "TEST", {"medium": "DEMO 水"}, {"medium"}),
    ("test_pressure", "TEST", {"test_pressure": "10 bar"}, {"test_pressure"}),
    (
        "arrival_date",
        "INTAKE",
        {"arrival_date": "2026-12-30"},
        {"arrival_date"},
    ),
    ("delivery_no", "INTAKE", {"delivery_no": "D-9"}, {"delivery_no"}),
    (
        "storage_location",
        "INTAKE",
        {"storage_location": "DEMO 倉"},
        {"storage_location"},
    ),
    (
        "received_qty",
        "INTAKE",
        {"received_qty": "5", "received_qty_unit": "組"},
        {"received_qty", "received_qty_unit"},
    ),
]


@pytest.mark.parametrize(
    "kind,changes,expected",
    [pytest.param(k, c, e, id=name) for name, k, c, e in _FIELD_CASES],
)
def test_every_patch_field_that_changes_bumps_the_version_and_is_audited(
    db_session, world, kind, changes, expected
):
    """SHT-R52、R54：任何欄位只要有變就升版並留一筆稽核；沒變不升、不留。"""
    batch, zone = _extras(db_session, world)
    changes = {
        key: (
            value.format(batch=batch, zone=zone)
            if isinstance(value, str)
            else value
        )
        for key, value in changes.items()
    }
    manager = _as(db_session, world, "engineer")
    task_id = _task(db_session, world, "PENDING", inspection_type=kind)
    path = f"/api/v1/inspection-tasks/{task_id}"
    changed = manager.patch(path, json={"expected_row_version": 1, **changes})
    assert changed.status_code == 200, changed.text
    assert changed.json()["row_version"] == 2
    events = _events(db_session, task_id, "inspection_task.updated")
    assert len(events) == 1
    assert set(events[0].after) == expected
    assert set(events[0].before) == expected
    again = manager.patch(path, json={"expected_row_version": 2, **changes})
    assert again.status_code == 200, again.text
    assert again.json()["row_version"] == 2
    assert len(_events(db_session, task_id, "inspection_task.updated")) == 1


def test_a_system_code_change_keeps_the_name_and_shows_in_the_event(
    db_session, world
):
    """只改代碼：名稱不動、版本加一、事件記前後代碼（審查必修 3）。"""
    manager = _as(db_session, world, "engineer")
    task_id = _task(db_session, world, "PENDING")
    response = manager.patch(
        f"/api/v1/inspection-tasks/{task_id}",
        json={
            "expected_row_version": 1,
            "system": {"name": "DEMO 系統", "code": "S-7"},
        },
    )
    assert response.status_code == 200, response.text
    event = _events(db_session, task_id, "inspection_task.updated")[0]
    assert event.before["system"] == {"name": "DEMO 系統", "code": None}
    assert event.after["system"] == {"name": "DEMO 系統", "code": "S-7"}
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(task_id))
    assert task.system_code == "S-7" and task.row_version == 2


def test_legacy_rename_and_relocate_without_a_version_still_work(
    db_session, world
):
    """過渡：主線舊畫面改名與改位置不帶版本，用鎖內目前版本；帶了仍要檢查。"""
    manager = _as(db_session, world, "engineer")
    task_id = _task(db_session, world, "PENDING")
    path = f"/api/v1/inspection-tasks/{task_id}"
    renamed = manager.patch(path, json={"name": "DEMO 舊畫面改名"})
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["row_version"] == 2
    moved = manager.patch(path, json={"location_text": "DEMO 舊畫面位置"})
    assert moved.status_code == 200, moved.text
    assert moved.json()["row_version"] == 3
    stale = manager.patch(
        path, json={"expected_row_version": 1, "name": "DEMO 過期"}
    )
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "inspection_task.version_conflict"
    assert len(_events(db_session, task_id, "inspection_task.updated")) == 2


def test_requests_sent_by_the_mainline_planning_screens_still_work(
    db_session, world
):
    """主線舊畫面（`admin/planning/api.ts`、origin/main）送出的請求原樣重放。

    主線的 `PlanningPage` 已不在 `App.tsx` 掛上路由，也沒有 `inspection-plans`
    端點，無法在瀏覽器實跑；這裡逐一重放 `updateTaskName`、`updateLocation`、
    `setSuggestedAssignee`、`dispatchTask`、`cancelTask`、`restoreTask`、
    `deleteDraftTask` 的方法、路徑與本文，確認回應都是舊畫面能處理的成功。
    """
    manager = _as(db_session, world, "engineer")
    draft = _task(db_session, world, "DRAFT")
    path = f"/api/v1/inspection-tasks/{draft}"
    # updateTaskName：{ name }
    renamed = manager.patch(path, json={"name": "DEMO 主線改名"})
    assert (
        renamed.status_code == 200
        and renamed.json()["name"] == "DEMO 主線改名"
    )
    # updateLocation：{ zone_id: null, location_text }
    moved = manager.patch(
        path, json={"zone_id": None, "location_text": "DEMO 主線位置"}
    )
    assert moved.status_code == 200, moved.text
    # setSuggestedAssignee：{ assignee_id }
    assigned = manager.post(
        path + ":assign", json={"assignee_id": str(world["field_user"].id)}
    )
    assert assigned.status_code == 200, assigned.text
    # dispatchTask：沒有本文
    sent = manager.post(path + ":dispatch")
    assert sent.status_code == 200, sent.text
    # cancelTask：{ reason }，restoreTask：沒有本文
    voided = manager.post(path + ":cancel", json={"reason": "DEMO 主線作廢"})
    assert voided.status_code == 200, voided.text
    restored = manager.post(path + ":restore")
    assert restored.status_code == 200, restored.text
    # deleteDraftTask：另一張草稿，沒有本文
    other = _task(db_session, world, "DRAFT")
    removed = manager.delete(f"/api/v1/inspection-tasks/{other}")
    assert removed.status_code == 204, removed.text
