"""IP-AC16：任務於建立時帶入並固定檢查層級（#646）。

``assert_inspection_level_flow`` 也被 PostgreSQL 版本
（``tests/db/test_planning_api_postgresql.py``）重用，讓同一套情境在兩種
資料庫上都驗證。
"""

from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import select

from app.models import (
    InspectionTask,
    TaskInspectionItem,
    TaskRequirementSnapshot,
)
from tests.api.test_inspection_planning_api import (
    _patch_item_from_open_version,
    _planning_world,
)


def _create_task(admin, project_id: Any, item_id: Any, **extra: Any):
    return admin.post(
        f"/api/v1/projects/{project_id}/inspection-tasks:create-batch",
        json={
            "mode": "DRAFT",
            "rows": [
                {
                    "name": "檢查任務",
                    "inspection_type": "TEST",
                    "system": {"name": "DEMO"},
                    "checklist_id": str(item_id),
                    "locations": [{"zone_id": None}],
                    **extra,
                }
            ],
        },
        headers={"Idempotency-Key": str(uuid4())},
    )


def _set_role(admin, project_id: Any, role: str):
    return admin.patch(
        f"/api/v1/projects/{project_id}",
        json={
            "company_role": role,
            "company_role_change_reason": "示範：調整本公司角色",
        },
    )


def _point(sequence: int, title: str) -> dict[str, Any]:
    return {
        "sequence": sequence,
        "title": title,
        "instruction": f"{title} 說明",
        "text_standard": {"text": f"{title} 標準"},
        "measurement_fields": [],
        "evidence_requirements": [{"min_count": 1}],
    }


def assert_inspection_level_flow(db_session, make_client) -> None:
    """IP-AC16：建立時帶入、之後改角色不回改既有任務、建立請求不收此欄。"""
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project_id = world["project"].id
    item_id = world["item"].id

    # 兩個點位，稍後 KD-55 重新查核時刪掉其中一個。
    item_url = f"/api/v1/projects/{project_id}/inspection-items/{item_id}"
    seeded = _patch_item_from_open_version(
        admin,
        item_url,
        json={"inspection_points": [_point(1, "保留點"), _point(2, "刪除點")]},
    )
    assert seeded.status_code == 200, seeded.text
    kept_point = seeded.json()["inspection_points"][0]

    first_response = _create_task(admin, project_id, item_id)
    assert first_response.status_code == 201, first_response.text
    first_sheet = first_response.json()["items"][0]["sheet"]

    # 層級已不在查驗單契約裡（暫存程式移除清單），直接讀資料列驗證。
    def level(task_id):
        db_session.expire_all()
        return db_session.get(
            InspectionTask, UUID(str(task_id))
        ).inspection_level

    first = {"id": first_sheet["id"]}
    assert level(first["id"]) == "self_inspection"

    changed = _set_role(admin, project_id, "supervisor")
    assert changed.status_code == 200, changed.text
    second_response = _create_task(admin, project_id, item_id)
    assert second_response.status_code == 201, second_response.text
    second_sheet = second_response.json()["items"][0]["sheet"]
    second = {"id": second_sheet["id"]}
    assert level(second["id"]) == "spot_check"

    # 建立請求不得帶此欄；被拒時不留下任何資料。
    before = len(
        db_session.scalars(
            select(InspectionTask).where(
                InspectionTask.project_id == project_id
            )
        ).all()
    )
    rejected = _create_task(
        admin, project_id, item_id, inspection_level="spot_check"
    )
    assert rejected.status_code == 422, rejected.text
    assert rejected.json()["error"]["code"] == "request.validation_failed"
    db_session.expire_all()
    after = len(
        db_session.scalars(
            select(InspectionTask).where(
                InspectionTask.project_id == project_id
            )
        ).all()
    )
    assert after == before == 2

    # 專案角色改回去，兩筆任務的層級都不變。
    assert _set_role(admin, project_id, "contractor").status_code == 200
    first_id, second_id = first["id"], second["id"]
    levels = {first_id: "self_inspection", second_id: "spot_check"}

    assert {task_id: level(task_id) for task_id in levels} == levels

    # 派出（DRAFT → PENDING）與 KD-55 重新查核、取消、恢復都不改層級。
    assert (
        admin.post(
            f"/api/v1/inspection-tasks/{second_id}:dispatch",
            json={"assignee_id": str(world["field_user"].id)},
        ).status_code
        == 200
    )
    assert (
        admin.post(
            f"/api/v1/inspection-tasks/{second_id}:cancel",
            json={"reason": "示範取消"},
        ).status_code
        == 200
    )
    restored = admin.post(f"/api/v1/inspection-tasks/{second_id}:restore")
    assert restored.status_code == 200, restored.text
    assert level(second_id) == "spot_check"

    # KD-55：刪除點位並選擇重新查核，兩筆任務的快照都會更新，層級不變。
    reinspected = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "inspection_points": [
                {"id": kept_point["id"], **_point(1, "保留點")}
            ],
            "apply_to_open_sheets": True,
            "reinspect": True,
        },
    )
    assert reinspected.status_code == 200, reinspected.text

    for task_id, expected in (
        (first_id, "self_inspection"),
        (second_id, "spot_check"),
    ):
        assert level(task_id) == expected
        if task_id == second_id:
            # 派出後的任務確實產生了新快照，證明重新查核真的發生過。
            snapshots = db_session.scalars(
                select(TaskRequirementSnapshot)
                .join(
                    TaskInspectionItem,
                    TaskInspectionItem.id
                    == TaskRequirementSnapshot.task_inspection_item_id,
                )
                .where(TaskInspectionItem.task_id == UUID(str(task_id)))
            ).all()
            assert len(snapshots) == 2
    # 第一筆任務（DRAFT）在 restore 與重新查核之後仍是原層級。
    assert level(first_id) == "self_inspection"


def test_level_is_recorded_at_creation_and_fixed_afterwards(
    db_session, make_client
):
    assert_inspection_level_flow(db_session, make_client)


def test_field_api_does_not_expose_inspection_level(db_session, make_client):
    # Field API 為白名單回應（inspection-planning 介面表）；層級屬內業
    # 欄位，現場畫面不顯示，所以不得多出此欄。
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project_id = world["project"].id
    task = _create_task(
        admin,
        project_id,
        world["item"].id,
        assignee_id=str(world["field_user"].id),
    )
    assert task.status_code == 201, task.text
    task_id = task.json()["items"][0]["sheet"]["id"]
    assert (
        admin.post(f"/api/v1/inspection-tasks/{task_id}:dispatch").status_code
        == 200
    )
    field = world["field"]
    listing = field.get("/api/v1/field/inspection-tasks")
    assert listing.status_code == 200, listing.text
    assert listing.json()["items"], listing.text
    assert all(
        "inspection_level" not in row for row in listing.json()["items"]
    )
    detail = field.get(f"/api/v1/field/inspection-tasks/{task_id}")
    assert detail.status_code == 200, detail.text
    assert "inspection_level" not in detail.json()
