"""T12／SHT-AC07、AC48：雙資料庫真 API、快照隔離與交易競爭。"""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from threading import Barrier
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.clock import utc_now
from app.models import (
    AuditLog,
    Evidence,
    EvidencePointLink,
    InspectionResult,
    InspectionTask,
    ProjectInspectionItem,
    ProjectMember,
    ResultDraft,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
)
from app.services.evidence_queries import calculate_photo_coverage
from tests.api.test_project_item_creation import (
    create_sheet,
    creation_world,
    item_body,
    path,
)
from tests.db.test_project_item_edit_concurrency import (
    db_session as db_session,
)
from tests.db.test_project_item_edit_concurrency import (
    engine as engine,
)
from tests.db.test_project_item_edit_concurrency import (
    make_client as make_client,
)


@pytest.fixture
def world(db_session, make_client):
    """透過真 API 建立專案資料，不使用已移除的計畫端點。"""
    return creation_world(db_session, make_client)


def create_checklist(world, *, count=2):
    body = item_body("DEMO checklist")
    # 項目與實測欄身分獨立，涵蓋多種變動及同一照片跨項連結。
    while len(body["inspection_points"]) < count:
        point = deepcopy(body["inspection_points"][1])
        point["sequence"] = len(body["inspection_points"]) + 1
        point["title"] = f"DEMO {point['sequence']}"
        body["inspection_points"].append(point)
    response = world.office.post(path(world), json=body)
    assert response.status_code == 201, response.text
    assert {
        "point_count",
        "used_sheet_count",
        "open_sheet_count",
        "last_used_at",
        "last_system",
        "inspection_type",
        "default_system",
        "source",
    } <= response.json().keys()
    return response.json()


def patch_body(item):
    """將讀回的實測欄 id 當 client_id，維持數值標準與欄位綁定。"""
    points = []
    for point in item["inspection_points"]:
        numeric = deepcopy(point["numeric_standard"])
        bound = numeric.pop("measurement_field_id") if numeric else None
        if numeric:
            numeric["measurement_field_client_id"] = bound
        fields = [
            {
                **{key: value for key, value in field.items()},
                "client_id": field["id"],
                "unit": None if field["id"] == bound else field["unit"],
            }
            for field in point["measurement_fields"]
        ]
        points.append(
            {
                **{
                    key: point[key]
                    for key in (
                        "id",
                        "sequence",
                        "title",
                        "instruction",
                        "text_standard",
                    )
                },
                "numeric_standard": numeric,
                "measurement_fields": fields,
                "evidence_requirements": [
                    {"min_count": row["min_count"]}
                    for row in point["evidence_requirements"]
                ],
            }
        )
    return {"inspection_points": points}


def sheet(world, item, name="DEMO sheet"):
    return create_sheet(world, name=name, checklist_id=item["id"])


def current(db, task_id):
    return db.scalars(
        select(TaskRequirementSnapshot)
        .join(
            TaskInspectionItem,
            TaskInspectionItem.id
            == TaskRequirementSnapshot.task_inspection_item_id,
        )
        .where(
            TaskInspectionItem.task_id == task_id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    ).one()


def add_records(db, world, task_id, point_ids):
    """快照修訂外鍵真實存在；歷史化不得刪除任何紀錄。"""
    association = db.scalars(
        select(TaskInspectionItem).where(TaskInspectionItem.task_id == task_id)
    ).one()
    task = db.get(InspectionTask, task_id)
    task.status = "IN_PROGRESS"
    for point_id in point_ids:
        db.add(
            InspectionResult(
                project_id=world.project_id,
                task_id=task_id,
                task_inspection_item_id=association.id,
                source_point_id=point_id,
                snapshot_revision=1,
                outcome="PASS",
                filled_by_snapshot={},
                judged_by_snapshot={},
                created_by=world.office_id,
                updated_by=world.office_id,
            )
        )
        db.add(
            ResultDraft(
                project_id=world.project_id,
                task_id=task_id,
                source_point_id=point_id,
                comment="DEMO draft",
                saved_by=world.office_id,
                saved_by_snapshot={},
                created_by=world.office_id,
                updated_by=world.office_id,
            )
        )
    evidence = Evidence(
        project_id=world.project_id,
        task_id=task_id,
        task_inspection_item_id=association.id,
        snapshot_revision=1,
        upload_key=uuid4(),
        request_fingerprint="d" * 64,
        uploader_snapshot={},
        label_source={},
        created_by=world.office_id,
        updated_by=world.office_id,
    )
    db.add(evidence)
    db.flush()
    for point_id in point_ids:
        db.add(
            EvidencePointLink(
                evidence_id=evidence.id,
                source_point_id=point_id,
                created_by=world.office_id,
                updated_by=world.office_id,
            )
        )
    db.commit()
    return evidence.id


@pytest.mark.parametrize("reinspect", [True, False])
def test_apply_classification_history_and_completed_isolation(
    world,
    db_session,
    reinspect,
):
    item = create_checklist(world, count=5)
    points = [UUID(p["id"]) for p in item["inspection_points"]]
    first = UUID(sheet(world, item)["id"])
    second = UUID(sheet(world, item, "DEMO stale")["id"])
    completed = UUID(sheet(world, item, "DEMO completed")["id"])
    draft = UUID(sheet(world, item, "DEMO draft")["id"])
    evidence_id = add_records(db_session, world, first, points)
    old = current(db_session, first).id
    completed_snapshot = current(db_session, completed).id
    completed_task = db_session.get(InspectionTask, completed)
    completed_task.status = "COMPLETED"
    # 第二張單與檢查表的內容不同步，預覽必須依該單快照判斷。
    stale_point = db_session.scalars(
        select(TaskSnapshotPoint).where(
            TaskSnapshotPoint.snapshot_id == current(db_session, second).id,
            TaskSnapshotPoint.source_point_id == points[0],
        )
    ).one()
    stale_point.title = "DEMO stale title"
    db_session.commit()
    body = patch_body(item)
    body["inspection_points"][0]["numeric_standard"]["value"] = "20"
    body["inspection_points"][1]["title"] = "DEMO text update"
    body["inspection_points"][2]["evidence_requirements"][0]["min_count"] = 2
    # 同時改標準與結構，必須分類 STRUCTURAL。
    body["inspection_points"][2]["text_standard"]["text"] = "DEMO new standard"
    body["inspection_points"].pop(3)
    added = deepcopy(item_body()["inspection_points"][1])
    added["sequence"] = 6
    body["inspection_points"].append(added)
    url = f"{path(world)}/{item['id']}"
    before_count = db_session.scalar(select(func.count(AuditLog.id)))
    preview = world.office.post(url + ":preview-change", json=body)
    assert preview.status_code == 200, preview.text
    data = preview.json()
    assert data["completed_sheet_count"] == 1
    assert len(data["open_sheets"]) == 3
    changes = next(
        s["points"] for s in data["open_sheets"] if s["id"] == str(first)
    )
    assert {p["change"] for p in changes} == {
        "STANDARD",
        "TEXT_ONLY",
        "STRUCTURAL",
        "REMOVED",
        "ADDED",
    }
    assert all(isinstance(point["point_id"], str) for point in changes)
    assert db_session.scalar(select(func.count(AuditLog.id))) == before_count
    missing = world.office.patch(url, json=body)
    assert missing.status_code == 409, missing.text
    assert missing.json()["error"]["code"].endswith("apply_choice_required")
    body["apply_to_open_sheets"] = True
    missing_reinspect = world.office.patch(url, json=body)
    assert missing_reinspect.status_code == 409, missing_reinspect.text
    body["reinspect"] = reinspect
    result = world.office.patch(url, json=body)
    assert result.status_code == 200, result.text
    db_session.expire_all()
    assert current(db_session, first).id != old
    assert current(db_session, completed).id == completed_snapshot
    assert db_session.get(InspectionTask, completed).status == "COMPLETED"
    assert current(db_session, draft).revision == 2
    resets = {points[2], points[3]} | ({points[0]} if reinspect else set())
    for model in (InspectionResult, ResultDraft):
        rows = db_session.scalars(select(model).where(model.task_id == first))
        assert {r.source_point_id for r in rows if r.voided_at} == resets
    links = db_session.scalars(
        select(EvidencePointLink).where(
            EvidencePointLink.evidence_id == evidence_id
        )
    ).all()
    assert {link.source_point_id for link in links if link.voided_at} == resets
    assert db_session.get(Evidence, evidence_id).voided_at is None
    coverage = calculate_photo_coverage(db_session, first)
    covered = {
        UUID(p["id"]): p["photo_count"]
        for item in coverage["items"]
        for p in item["points"]
    }
    assert covered[points[2]] == 0
    assert covered[points[1]] == 1
    assert (
        db_session.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.event_type == "inspection_task.checklist_applied"
            )
        )
        == 3
    )
    assert all(
        not a.needs_reinspection
        for a in db_session.scalars(select(TaskInspectionItem))
    )


def test_apply_false_then_resubmit_syncs_unchanged_source(world, db_session):
    item = create_checklist(world)
    task_id = UUID(sheet(world, item)["id"])
    old_snapshot = current(db_session, task_id).id
    body = {"title": "DEMO revised", "apply_to_open_sheets": False}
    url = f"{path(world)}/{item['id']}"
    result = world.office.patch(url, json=body)
    assert result.status_code == 200, result.text
    db_session.expire_all()
    assert current(db_session, task_id).id == old_snapshot
    body["apply_to_open_sheets"] = True
    result = world.office.patch(url, json=body)
    assert result.status_code == 200, result.text
    db_session.expire_all()
    assert current(db_session, task_id).title == "DEMO revised"


def test_reorder_keeps_identity_results_and_photo(world, db_session):
    item = create_checklist(world)
    task_id = UUID(sheet(world, item)["id"])
    points = [UUID(p["id"]) for p in item["inspection_points"]]
    evidence_id = add_records(db_session, world, task_id, points)
    body = patch_body(item)
    for point in body["inspection_points"]:
        point["sequence"] = 3 - point["sequence"]
    body["inspection_points"][0]["measurement_fields"].reverse()
    body["apply_to_open_sheets"] = True
    url = f"{path(world)}/{item['id']}"
    preview = world.office.post(url + ":preview-change", json=body)
    assert preview.status_code == 200, preview.text
    assert {
        p["change"] for p in preview.json()["open_sheets"][0]["points"]
    } == {"TEXT_ONLY"}
    result = world.office.patch(url, json=body)
    assert result.status_code == 200, result.text
    assert {p["id"] for p in result.json()["inspection_points"]} == {
        str(point) for point in points
    }
    db_session.expire_all()
    assert not any(
        r.voided_at
        for r in db_session.scalars(
            select(InspectionResult).where(InspectionResult.task_id == task_id)
        )
    )
    assert db_session.get(Evidence, evidence_id).voided_at is None


@pytest.mark.parametrize(
    "invalid",
    ["point_foreign", "point_duplicate", "field_foreign", "field_duplicate"],
)
def test_invalid_identity_atomic(world, db_session, invalid):
    item = create_checklist(world)
    body = patch_body(item)
    points = body["inspection_points"]
    if invalid == "point_foreign":
        points[0]["id"] = str(uuid4())
    elif invalid == "point_duplicate":
        points[1]["id"] = points[0]["id"]
    elif invalid == "field_foreign":
        points[0]["measurement_fields"][0]["id"] = str(uuid4())
    else:
        fields = points[0]["measurement_fields"]
        fields[1]["id"] = fields[0]["id"]
    result = world.office.patch(f"{path(world)}/{item['id']}", json=body)
    assert result.status_code == 422, result.text
    db_session.expire_all()
    assert (
        db_session.get(
            ProjectInspectionItem, UUID(item["id"])
        ).standard_revision
        == 1
    )


def test_new_fields_list_visibility_and_usage(world, db_session):
    body = item_body("DEMO datetime")
    body["inspection_type"] = "TEST"
    body["default_system"] = {"name": "DEMO system", "code": "DEMO"}
    body["inspection_points"][1]["measurement_fields"] = [
        {
            "client_id": str(uuid4()),
            "name": "DEMO start",
            "field_type": "datetime",
            "required": False,
            "time_role": "START",
        }
    ]
    result = world.office.post(path(world), json=body)
    assert result.status_code == 201, result.text
    item = result.json()
    field = item["inspection_points"][1]["measurement_fields"][0]
    assert (field["field_type"], field["required"], field["time_role"]) == (
        "datetime",
        False,
        "START",
    )
    task_id = sheet(world, item)["id"]
    result = world.office.get(path(world) + "?include=points&sort=RECENT")
    assert result.status_code == 200, result.text
    row = result.json()["items"][0]
    assert row["used_sheet_count"] == row["open_sheet_count"] == 1
    assert row["last_system"] == {"name": "DEMO", "code": None}
    assert result.json()["recent"] == {"inspection_type": "TEST"}
    member = db_session.scalars(
        select(ProjectMember).where(ProjectMember.user_id == world.office_id)
    ).one()
    member.role = "viewer"
    db_session.commit()
    result = world.office.get(path(world) + "?sort=RECENT")
    assert result.status_code == 200, result.text
    row = result.json()["items"][0]
    assert all(
        row[key] is None
        for key in (
            "last_used_at",
            "last_system",
            "used_sheet_count",
            "open_sheet_count",
            "inspection_points",
        )
    )
    assert result.json()["recent"] is None
    tasks = world.office.get(f"{path(world)}/{item['id']}/tasks")
    assert tasks.status_code == 200, tasks.text
    assert str(task_id) not in {t["id"] for t in tasks.json()["items"]}


@pytest.mark.parametrize("invalid", ["unit", "role", "duplicate", "empty"])
def test_datetime_and_point_validation(world, invalid):
    body = item_body()
    field = {
        "client_id": str(uuid4()),
        "name": "DEMO time",
        "field_type": "datetime",
        "time_role": "START",
    }
    body["inspection_points"][1]["measurement_fields"] = [field]
    if invalid == "unit":
        field["unit"] = "mm"
    elif invalid == "role":
        field["field_type"] = "text"
    elif invalid == "duplicate":
        body["inspection_points"][1]["measurement_fields"].append(
            {**field, "client_id": str(uuid4())}
        )
    else:
        body["inspection_points"] = []
    response = world.office.post(path(world), json=body)
    assert response.status_code == 422, response.text
    if invalid == "duplicate":
        assert "time_role_duplicate" in response.text


def test_delete_counts_and_activation_idempotence(world, db_session):
    item = create_checklist(world)
    sheet(world, item)
    url = f"{path(world)}/{item['id']}"
    result = world.office.delete(url)
    assert result.status_code == 409, result.text
    assert result.json()["error"]["details"] == {
        "sheet_count": 1,
        "draft_count": 1,
        "with_record_count": 0,
    }
    for action in ("deactivate", "activate"):
        result = world.office.post(url + ":" + action)
        assert result.status_code == 200, result.text
        before = db_session.scalar(select(func.count(AuditLog.id)))
        result = world.office.post(url + ":" + action)
        assert result.status_code == 200, result.text
        assert db_session.scalar(select(func.count(AuditLog.id))) == before


def test_parallel_edits_are_serialized(world, engine, make_client):
    item = create_checklist(world)
    task_id = UUID(sheet(world, item)["id"])
    barrier = Barrier(2)
    clients = [make_client(), make_client()]
    for client in clients:
        client.cookies.update(world.office.cookies)

    def update(index):
        barrier.wait(timeout=10)
        return clients[index].patch(
            f"{path(world)}/{item['id']}",
            json={
                "title": f"DEMO concurrent {index}",
                "apply_to_open_sheets": True,
            },
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(update, [0, 1]))
    assert [r.status_code for r in responses] == [200, 200], [
        r.text for r in responses
    ]
    with Session(engine) as db:
        source = db.get(ProjectInspectionItem, UUID(item["id"]))
        assert source is not None
        assert source.standard_revision == 3
        assert current(db, task_id).revision == 3
        assert current(db, task_id).title == source.title


@pytest.mark.parametrize(
    "change",
    ["add_field", "remove_field", "unit", "datetime", "required", "photos"],
)
def test_structural_changes_force_refill_with_false(
    world,
    db_session,
    change,
):
    item = create_checklist(world)
    task_id = UUID(sheet(world, item)["id"])
    point_id = UUID(item["inspection_points"][0]["id"])
    evidence_id = add_records(db_session, world, task_id, [point_id])
    body = patch_body(item)
    point = body["inspection_points"][0]
    if change == "add_field":
        point["measurement_fields"].append(
            {
                "client_id": str(uuid4()),
                "name": "DEMO new required",
                "field_type": "text",
            }
        )
    elif change == "remove_field":
        point["measurement_fields"].pop()
    elif change == "unit":
        point["numeric_standard"]["unit"] = "cm"
    elif change == "datetime":
        point["measurement_fields"][1].update(
            field_type="datetime",
            time_role="START",
        )
    elif change == "required":
        point["measurement_fields"][1]["required"] = False
    else:
        point["evidence_requirements"][0]["min_count"] += 1
    body.update(apply_to_open_sheets=True, reinspect=False)
    result = world.office.patch(f"{path(world)}/{item['id']}", json=body)
    assert result.status_code == 200, result.text
    db_session.expire_all()
    assert (
        db_session.scalars(
            select(InspectionResult).where(InspectionResult.task_id == task_id)
        )
        .one()
        .void_reason
        == "STANDARD_CHANGED"
    )
    assert (
        db_session.get(Evidence, evidence_id).void_reason == "STANDARD_CHANGED"
    )
    assert (
        db_session.scalars(
            select(ResultDraft).where(ResultDraft.task_id == task_id)
        )
        .one()
        .void_reason
        == "STANDARD_CHANGED"
    )


def test_template_copy_new_fields_and_type_filter(world, db_session):
    from app.models import (
        ProjectMeasurementField,
        TemplateCategory,
        TemplateEvidenceRequirement,
        TemplateInspectionPoint,
        TemplateItem,
        TemplateMeasurementField,
        TemplateSystem,
    )

    audit = {"created_by": world.admin_id, "updated_by": world.admin_id}
    category = TemplateCategory(name="DEMO category", **audit)
    db_session.add(category)
    db_session.flush()
    system = TemplateSystem(
        category_id=category.id, name="DEMO system", code="DEMO", **audit
    )
    db_session.add(system)
    db_session.flush()
    template = TemplateItem(
        system_id=system.id,
        sequence=1,
        title="DEMO template",
        instruction="DEMO",
        inspection_type="TEST",
        **audit,
    )
    db_session.add(template)
    db_session.flush()
    point = TemplateInspectionPoint(
        template_item_id=template.id,
        sequence=1,
        title="DEMO",
        instruction="",
        **audit,
    )
    db_session.add(point)
    db_session.flush()
    db_session.add_all(
        [
            TemplateMeasurementField(
                inspection_point_id=point.id,
                name="DEMO datetime",
                field_type="text",
                value_format="DATETIME",
                required=False,
                time_role="START",
                sort_order=0,
                **audit,
            ),
            TemplateEvidenceRequirement(
                inspection_point_id=point.id,
                evidence_type="photo",
                required=True,
                min_count=1,
                **audit,
            ),
        ]
    )
    db_session.commit()
    listing = world.office.get(
        f"/api/v1/projects/{world.project_id}/templates?inspection_type=TEST"
    )
    assert listing.status_code == 200, listing.text
    row = listing.json()["items"][0]
    assert row["point_count"] == 1
    assert row["name"] == "DEMO template"
    assert row["category_name"] == "DEMO category"
    expanded = world.office.get(
        f"/api/v1/projects/{world.project_id}/templates?include=points"
    )
    assert expanded.status_code == 200, expanded.text
    field_out = expanded.json()["items"][0]["inspection_points"][0][
        "measurement_fields"
    ][0]
    assert field_out["field_type"] == "datetime"
    assert field_out["required"] is False
    assert row["system"] == {"name": "DEMO system", "code": "DEMO"}
    assert (
        world.office.get(
            f"/api/v1/projects/{world.project_id}/templates?inspection_type=BUILD"
        ).json()["items"]
        == []
    )
    response = world.office.post(
        path(world) + ":apply-template", json={"template_id": str(template.id)}
    )
    assert response.status_code == 201, response.text
    copied_id = UUID(response.json()[0]["id"])
    db_session.expire_all()
    copied = db_session.get(ProjectInspectionItem, copied_id)
    assert copied.inspection_type == "TEST"
    assert copied.default_system_name == "DEMO system"
    assert copied.default_system_code == "DEMO"
    field = db_session.scalars(
        select(ProjectMeasurementField).where(
            ProjectMeasurementField.project_inspection_item_id == copied_id
        )
    ).one()
    assert (field.required, field.value_format, field.time_role) == (
        False,
        "DATETIME",
        "START",
    )


def test_lock_timeout_retries_then_busy_without_write(
    world,
    db_session,
    monkeypatch,
):
    from sqlalchemy.exc import OperationalError

    from app.services import project_inspection_items_edit as editing

    item = create_checklist(world)
    calls = []

    class LockTimeoutError(Exception):
        sqlstate = "55P03"

    def locked(*args, **kwargs):
        calls.append(1)
        raise OperationalError("SELECT FOR UPDATE", {}, LockTimeoutError())

    monkeypatch.setattr(editing, "lock_rows", locked)
    response = world.office.patch(
        f"{path(world)}/{item['id']}", json={"title": "DEMO blocked"}
    )
    assert response.status_code == 503, response.text
    assert response.json()["error"]["code"] == "server.busy"
    assert len(calls) == 3
    db_session.expire_all()
    assert (
        db_session.get(ProjectInspectionItem, UUID(item["id"])).title
        == item["title"]
    )


def test_open_and_delete_do_not_leave_orphan(world, engine, make_client):
    item = create_checklist(world)
    barrier = Barrier(2)
    clients = [make_client(), make_client()]
    for client in clients:
        client.cookies.update(world.office.cookies)

    def create():
        barrier.wait(timeout=10)
        return clients[0].post(
            f"/api/v1/projects/{world.project_id}/inspection-tasks:create-batch",
            headers={"Idempotency-Key": str(uuid4())},
            json={
                "mode": "DRAFT",
                "rows": [
                    {
                        "name": "DEMO concurrent",
                        "inspection_type": "TEST",
                        "system": {"name": "DEMO"},
                        "checklist_id": item["id"],
                        "locations": [{"zone_id": None}],
                    }
                ],
            },
        )

    def delete():
        barrier.wait(timeout=10)
        return clients[1].delete(f"{path(world)}/{item['id']}")

    with ThreadPoolExecutor(max_workers=2) as pool:
        created = pool.submit(create)
        deleted = pool.submit(delete)
        responses = created.result(), deleted.result()
    assert tuple(r.status_code for r in responses) in {
        (201, 409),
        (422, 204),
        (404, 204),
    }, [r.text for r in responses]
    with Session(engine) as db:
        assert not db.execute(
            select(TaskInspectionItem.id)
            .outerjoin(
                ProjectInspectionItem,
                ProjectInspectionItem.id
                == TaskInspectionItem.project_inspection_item_id,
            )
            .where(ProjectInspectionItem.id.is_(None))
        ).all()


def test_list_filters_and_bound_cursor(world):
    items = []
    for index, kind in enumerate(("TEST", "BUILD", None)):
        body = item_body(f"DEMO filter {index}")
        body["inspection_type"] = kind
        response = world.office.post(path(world), json=body)
        assert response.status_code == 201, response.text
        items.append(response.json())
    assert (
        world.office.post(
            f"{path(world)}/{items[1]['id']}:deactivate"
        ).status_code
        == 200
    )
    listing = world.office.get(
        path(world),
        params={
            "inspection_type": "TEST",
            "limit": 1,
            "q": "demo FILTER",
        },
    )
    assert listing.status_code == 200, listing.text
    assert listing.json()["items"][0]["id"] == items[0]["id"]
    cursor = listing.json()["next_cursor"]
    assert cursor is not None
    next_page = world.office.get(
        path(world),
        params={
            "inspection_type": "TEST",
            "limit": 1,
            "q": "demo FILTER",
            "cursor": cursor,
        },
    )
    assert next_page.status_code == 200, next_page.text
    assert next_page.json()["items"][0]["id"] == items[2]["id"]
    wrong_filter = world.office.get(
        path(world),
        params={
            "inspection_type": "BUILD",
            "cursor": cursor,
        },
    )
    assert wrong_filter.status_code == 422, wrong_filter.text
    inactive = world.office.get(path(world), params={"is_active": "false"})
    assert inactive.status_code == 200, inactive.text
    assert [i["id"] for i in inactive.json()["items"]] == [items[1]["id"]]
    active = world.office.get(path(world), params={"is_active": "true"})
    assert active.status_code == 200, active.text
    assert len(active.json()["items"]) == 2


def test_creation_structure_limits(world):
    body = item_body("DEMO point boundaries")
    missing_instruction = deepcopy(body)
    missing_instruction.pop("instruction")
    response = world.office.post(path(world), json=missing_instruction)
    assert response.status_code == 422, response.text
    point = deepcopy(body["inspection_points"][1])
    body["inspection_points"] = [
        {**deepcopy(point), "sequence": index + 1} for index in range(201)
    ]
    too_many = world.office.post(path(world), json=body)
    assert too_many.status_code == 422, too_many.text
    body["inspection_points"].pop()
    accepted = world.office.post(path(world), json=body)
    assert accepted.status_code == 201, accepted.text
    assert len(accepted.json()["inspection_points"]) == 200
    body = item_body("DEMO field boundaries")
    body["inspection_points"] = [point]
    point["measurement_fields"] = [
        {
            "client_id": str(uuid4()),
            "name": f"DEMO field {index}",
            "field_type": "text",
        }
        for index in range(51)
    ]
    too_many = world.office.post(path(world), json=body)
    assert too_many.status_code == 422, too_many.text
    point["measurement_fields"].pop()
    accepted = world.office.post(path(world), json=body)
    assert accepted.status_code == 201, accepted.text
    assert (
        len(accepted.json()["inspection_points"][0]["measurement_fields"])
        == 50
    )


def test_delete_counts_historical_records_and_cancelled_sheets(
    world, db_session
):
    item = create_checklist(world)
    task_id = UUID(sheet(world, item)["id"])
    point_id = UUID(item["inspection_points"][0]["id"])
    add_records(db_session, world, task_id, [point_id])
    result = db_session.scalars(
        select(InspectionResult).where(InspectionResult.task_id == task_id)
    ).one()
    result.voided_at = utc_now()
    result.void_reason = "STANDARD_CHANGED"
    task = db_session.get(InspectionTask, task_id)
    task.status = "CANCELLED"
    task.cancelled_from_status = "IN_PROGRESS"
    task.cancellation_reason = "DEMO cancel"
    task.cancelled_at = utc_now()
    task.cancelled_by = world.office_id
    db_session.commit()
    response = world.office.delete(f"{path(world)}/{item['id']}")
    assert response.status_code == 409, response.text
    assert response.json()["error"]["details"] == {
        "sheet_count": 1,
        "draft_count": 0,
        "with_record_count": 1,
    }


@pytest.mark.parametrize("reinspect", [True, False])
def test_draft_only_standard_change_requires_choice_and_retains_content(
    world, db_session, reinspect
):
    """SHT-R48：只有草稿仍提示件數，重查留歷史，保留時不丟失草稿。"""
    item = create_checklist(world)
    task_id = UUID(sheet(world, item)["id"])
    point_id = UUID(item["inspection_points"][0]["id"])
    draft = ResultDraft(
        project_id=world.project_id,
        task_id=task_id,
        source_point_id=point_id,
        comment="DEMO unsent content",
        saved_by=world.office_id,
        saved_by_snapshot={},
        created_by=world.office_id,
        updated_by=world.office_id,
    )
    db_session.add(draft)
    db_session.commit()
    draft_id = draft.id
    body = patch_body(item)
    body["inspection_points"][0]["numeric_standard"]["value"] = "20"
    url = f"{path(world)}/{item['id']}"
    preview = world.office.post(url + ":preview-change", json=body)
    assert preview.status_code == 200, preview.text
    assert preview.json()["draft_count"] == 1
    change = preview.json()["open_sheets"][0]["points"][0]
    assert change["has_result"] is False
    assert change["draft_count"] == 1
    body["apply_to_open_sheets"] = True
    refused = world.office.patch(url, json=body)
    assert refused.status_code == 409, refused.text
    assert refused.json()["error"]["code"].endswith(
        "reinspection_choice_required"
    )
    db_session.expire_all()
    assert db_session.get(ResultDraft, draft_id).voided_at is None
    body["reinspect"] = reinspect
    applied = world.office.patch(url, json=body)
    assert applied.status_code == 200, applied.text
    db_session.expire_all()
    saved = db_session.get(ResultDraft, draft_id)
    assert saved.comment == "DEMO unsent content"
    assert (saved.voided_at is not None) is reinspect
    assert saved.void_reason == ("STANDARD_CHANGED" if reinspect else None)
