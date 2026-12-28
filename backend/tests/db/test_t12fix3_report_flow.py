"""T12FIX3：作廢項次照片連結不得進報告選取來源。"""

from copy import deepcopy
from io import BytesIO
from uuid import UUID, uuid4

from PIL import Image
from sqlalchemy import select

from app.models import (
    EvidencePointLink,
    InspectionResult,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
)
from tests.api.test_evidence_upload import _upload
from tests.api.test_project_item_creation import (
    create_sheet,
    creation_world,
    path,
)
from tests.db.test_project_item_edit_concurrency import (
    db_session as db_session,
)
from tests.db.test_project_item_edit_concurrency import engine as engine
from tests.db.test_project_item_edit_concurrency import (
    make_client as make_client,
)


def _patch_body(item):
    """以 HTTP 讀回資料建 PATCH，保留項次與實測欄識別。"""
    points = []
    for point in item["inspection_points"]:
        numeric = deepcopy(point["numeric_standard"])
        bound = numeric.pop("measurement_field_id") if numeric else None
        if numeric:
            numeric["measurement_field_client_id"] = bound
        fields = [
            {
                **field,
                "client_id": field["id"],
                "unit": None if field["id"] == bound else field["unit"],
            }
            for field in point["measurement_fields"]
        ]
        points.append(
            {
                key: point[key]
                for key in (
                    "id",
                    "sequence",
                    "title",
                    "instruction",
                    "text_standard",
                )
            }
            | {
                "numeric_standard": numeric,
                "measurement_fields": fields,
                "evidence_requirements": [
                    {"min_count": row["min_count"]}
                    for row in point["evidence_requirements"]
                ],
            }
        )
    return {
        "content_version": item["content_version"],
        "inspection_points": points,
    }


def _put(client, task_id, point_id):
    """以正式 HTTP 結果入口重填指定來源項次。"""
    return client.put(
        f"/api/v1/inspection-tasks/{task_id}/results/{point_id}",
        json={"outcome": "PASS"},
    )


def _photo(color):
    """讓重填照片具有不同內容，避免重用舊照片而復活歷史連結。"""
    output = BytesIO()
    Image.new("RGB", (1200, 800), color).save(output, "JPEG", quality=90)
    return output.getvalue()


def _active_result_id(db, item_id, point_id):
    """PUT 回應不公開結果 id，唯讀核對報告是否沿用有效結果。"""
    db.expire_all()
    return db.scalars(
        select(InspectionResult.id).where(
            InspectionResult.task_inspection_item_id == item_id,
            InspectionResult.source_point_id == point_id,
            InspectionResult.voided_at.is_(None),
        )
    ).one()


def test_report_sources_exclude_voided_photo_point_after_real_completion(
    db_session, make_client, monkeypatch, tmp_path
):
    """套用重查 p 後，舊照片只仍連 q，p 以新結果完成。"""
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    world = creation_world(db_session, make_client)
    body = {
        "title": "DEMO report source checklist",
        "instruction": "DEMO checklist",
        "inspection_points": [
            {
                "sequence": sequence,
                "title": title,
                "instruction": "DEMO inspect",
                "text_standard": {"text": "DEMO original standard"},
                "measurement_fields": [],
                "evidence_requirements": [{"min_count": 1}],
            }
            for sequence, title in ((1, "DEMO p"), (2, "DEMO q"))
        ],
    }
    created = world.office.post(path(world), json=body)
    print(f"HTTP checklist create: {created.status_code}")
    assert created.status_code == 201, created.text
    item_id = UUID(created.json()["id"])
    p_source_id, q_source_id = [
        UUID(point["id"]) for point in created.json()["inspection_points"]
    ]

    sheet = create_sheet(
        world,
        name="DEMO report flow task",
        checklist_id=item_id,
    )
    task_id = sheet["id"]
    task_item = db_session.scalars(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id == UUID(task_id)
        )
    ).one()
    response = world.office.post(
        f"/api/v1/inspection-tasks/{task_id}:dispatch",
        json={"assignee_id": str(world.office_id)},
    )
    print(f"HTTP task dispatch: {response.status_code}")
    assert response.status_code == 200, response.text
    response = world.office.post(f"/api/v1/inspection-tasks/{task_id}:start")
    print(f"HTTP task start: {response.status_code}")
    assert response.status_code == 200, response.text

    p_result = _put(world.office, task_id, p_source_id)
    print(f"HTTP result p: {p_result.status_code}")
    assert p_result.status_code == 201, p_result.text
    q_result = _put(world.office, task_id, q_source_id)
    print(f"HTTP result q: {q_result.status_code}")
    assert q_result.status_code == 201, q_result.text
    q_result_id = _active_result_id(db_session, task_item.id, q_source_id)

    image = _photo((40, 90, 130))
    flow_world = {
        "field": world.office,
        "task_id": task_id,
        "task_item": task_item,
    }
    uploaded = _upload(
        flow_world,
        task_id,
        task_item.id,
        [p_source_id, q_source_id],
        image,
        uuid4(),
    )
    print(f"HTTP photo upload p+q: {uploaded.status_code}")
    assert uploaded.status_code == 201, uploaded.text
    old_photo_id = UUID(uploaded.json()["id"])

    item_url = f"{path(world)}/{item_id}"
    listed = world.office.get(path(world), params={"include": "points"})
    print(f"HTTP checklist list: {listed.status_code}")
    assert listed.status_code == 200, listed.text
    item_data = next(
        item for item in listed.json()["items"] if item["id"] == str(item_id)
    )
    patch = _patch_body(item_data)
    patch["inspection_points"][0]["text_standard"] = {
        "text": "DEMO revised standard"
    }
    preview = world.office.post(item_url + ":preview-change", json=patch)
    print(f"HTTP checklist preview: {preview.status_code}")
    assert preview.status_code == 200, preview.text
    preview_data = preview.json()
    changes = next(
        task["points"]
        for task in preview_data["open_sheets"]
        if task["id"] == task_id
    )
    assert len(changes) == 1
    assert changes[0]["point_id"] == str(p_source_id)
    assert changes[0]["change"] == "STANDARD"
    patch.update(
        preview_token=preview_data["preview_token"],
        apply_to_open_sheets=True,
        reinspect=True,
    )
    applied = world.office.patch(item_url, json=patch)
    print(f"HTTP checklist apply: {applied.status_code}")
    assert applied.status_code == 200, applied.text

    db_session.expire_all()
    old_links = db_session.scalars(
        select(EvidencePointLink).where(
            EvidencePointLink.evidence_id == old_photo_id
        )
    ).all()
    assert {row.source_point_id for row in old_links if row.voided_at} == {
        p_source_id
    }
    assert {
        row.source_point_id for row in old_links if row.voided_at is None
    } == {q_source_id}
    print(
        "DATA old photo links after apply:",
        [(str(row.source_point_id), str(row.voided_at)) for row in old_links],
    )

    current_points = db_session.scalars(
        select(TaskSnapshotPoint)
        .join(
            TaskRequirementSnapshot,
            TaskSnapshotPoint.snapshot_id == TaskRequirementSnapshot.id,
        )
        .where(
            TaskRequirementSnapshot.task_inspection_item_id == task_item.id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
        .order_by(TaskSnapshotPoint.sequence)
    ).all()
    p_current_id = next(row.id for row in current_points if row.sequence == 1)
    q_current_id = next(row.id for row in current_points if row.sequence == 2)
    print(
        "DATA source/current point ids:",
        {
            "p": [str(p_source_id), str(p_current_id)],
            "q": [str(q_source_id), str(q_current_id)],
        },
    )

    new_p_result = _put(world.office, task_id, p_source_id)
    print(f"HTTP new p result: {new_p_result.status_code}")
    assert new_p_result.status_code == 201, new_p_result.text
    new_p_result_id = _active_result_id(db_session, task_item.id, p_source_id)
    new_p_photo = _upload(
        flow_world,
        task_id,
        task_item.id,
        p_source_id,
        _photo((150, 30, 70)),
        uuid4(),
    )
    print(f"HTTP new p photo: {new_p_photo.status_code}")
    assert new_p_photo.status_code == 201, new_p_photo.text
    assert new_p_photo.json()["id"] != str(old_photo_id)

    checked = world.office.get(
        f"/api/v1/field/inspection-tasks/{task_id}/completion-check"
    )
    print(f"HTTP completion check: {checked.status_code}")
    print("HTTP completion check body:", checked.json())
    assert checked.status_code == 200, checked.text
    assert checked.json()["ready"] is True
    completed = world.office.post(
        f"/api/v1/inspection-tasks/{task_id}:complete",
    )
    print(f"HTTP completion: {completed.status_code}")
    print("HTTP completion body:", completed.json())
    assert completed.status_code == 200, completed.text
    assert completed.json()["status"] == "COMPLETED"

    sources = world.office.get(
        f"/api/v1/projects/{world.project_id}/report-preview/sources"
    )
    print(f"HTTP report preview sources: {sources.status_code}")
    assert sources.status_code == 200, sources.text
    print("HTTP report preview sources body:", sources.json())
    source = next(
        row for row in sources.json()["items"] if row["task_id"] == task_id
    )
    p_point = next(
        point for point in source["points"] if point["sequence"] == 1
    )
    q_point = next(
        point for point in source["points"] if point["sequence"] == 2
    )
    assert p_point["title"] == "DEMO p"
    assert q_point["title"] == "DEMO q"
    assert p_point["id"] == str(p_current_id)
    assert q_point["id"] == str(q_current_id)
    assert p_point["result_id"] == str(new_p_result_id)
    assert q_point["result_id"] == str(q_result_id)
    old_photo = next(
        photo for photo in source["photos"] if photo["id"] == str(old_photo_id)
    )

    assert str(q_current_id) in old_photo["point_ids"]
    print("DATA old photo returned point ids:", old_photo["point_ids"])
    print("DATA expected active point ids:", [str(q_current_id)])
    assert old_photo["point_ids"] == [str(q_current_id)]
    assert str(p_current_id) not in old_photo["point_ids"]
