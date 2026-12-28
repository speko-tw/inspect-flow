"""RPT-R01/R41/R42：整張來源、批次冪等與單份草稿的真 HTTP 契約。"""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select

from app.models import Report, ReportSelection, TaskInspectionItem
from tests.api.test_report_records import _client
from tests.db.conftest import create_root_user_with_company, make_system_admin
from tests.services.test_report_selection import _world


@pytest.fixture
def source_env(db_session):
    """同一張已完成查驗單含兩個內部項目，來源只應回一列。"""
    actor = create_root_user_with_company(db_session, "DEMOB3SOURCES")
    make_system_admin(actor)
    db_session.flush()
    world = _world(db_session, actor)
    client = _client(db_session, actor)
    return db_session, actor, world, client


def test_source_is_one_sheet_with_safe_photos(source_env):
    db, actor, world, client = source_env
    base = f"/api/v1/projects/{world['project'].id}"
    response = client.get(f"{base}/report-preview/sources")
    assert response.status_code == 200, response.text
    assert len(response.json()["items"]) == 1
    row = response.json()["items"][0]
    assert row["task_id"] == str(world["task"].id)
    assert row["eligible"] is True
    assert row["location"]["zone_id"] == str(world["zone"].id)
    assert "plan_id" not in row
    assert "storage_key" not in str(row)
    # 一張單含兩個內部項目：逐項列出各自的檢查項目與照片，
    # 前端才能取消個別檢查項目與照片。
    assert {entry["id"] for entry in row["items"]} == {
        str(world["task_item"].id),
        str(world["recheck_item"].id),
    }
    listed_points = [
        pid for entry in row["items"] for pid in entry["point_ids"]
    ]
    assert sorted(listed_points) == sorted(
        point["id"] for point in row["points"]
    )
    listed_photos = [
        pid for entry in row["items"] for pid in entry["photo_ids"]
    ]
    assert sorted(listed_photos) == sorted(
        photo["id"] for photo in row["photos"]
    )
    expanded = client.post(
        f"{base}/reports:expand", json={"task_ids": [row["task_id"]]}
    )
    assert expanded.status_code == 200, expanded.text
    keys = {
        (r["selection_type"], r["source_record_id"])
        for r in expanded.json()["selections"]
    }
    assert ("inspection_item", str(world["task_item"].id)) in keys
    assert ("inspection_item", str(world["recheck_item"].id)) in keys
    assert ("measurement", str(world["measurement"].id)) in keys
    assert ("evidence", str(world["photo"].id)) in keys


def test_batch_replay_conflict_and_missing_key(source_env):
    db, actor, world, client = source_env
    url = f"/api/v1/projects/{world['project'].id}/reports:batch-create"
    body = {
        "task_ids": [str(world["task"].id)],
        "template_version_id": str(world["report"].template_version_id),
        "group_by": ["system", "type"],
    }
    before = db.scalar(select(func.count()).select_from(Report))
    preview = client.post(url, json={**body, "dry_run": True})
    assert preview.status_code == 200, preview.text
    assert preview.json()["groups"][0]["report_id"] is None
    assert db.scalar(select(func.count()).select_from(Report)) == before
    assert client.post(url, json=body).status_code == 422
    headers = {"Idempotency-Key": str(uuid4())}
    first = client.post(url, json=body, headers=headers)
    assert first.status_code == 201, first.text
    replay = client.post(url, json=body, headers=headers)
    assert replay.status_code == 200, replay.text
    assert replay.json() == first.json()
    assert db.scalar(select(func.count()).select_from(Report)) == before + 1
    changed = client.post(url, json={**body, "group_by": []}, headers=headers)
    assert changed.status_code == 409, changed.text
    assert changed.json()["error"]["code"] == "report.idempotency_conflict"
    assert db.scalar(select(func.count()).select_from(Report)) == before + 1


def test_single_draft_expands_task_ids_and_rejects_two_modes(source_env):
    db, actor, world, client = source_env
    url = f"/api/v1/projects/{world['project'].id}/reports"
    body = {
        "task_ids": [str(world["task"].id)],
        "template_version_id": str(world["report"].template_version_id),
    }
    invalid = client.post(url, json={**body, "selections": []})
    assert invalid.status_code == 422, invalid.text
    response = client.post(url, json=body)
    assert response.status_code == 201, response.text
    report_id = UUID(response.json()["id"])
    items = set(
        db.scalars(
            select(ReportSelection.source_record_id).where(
                ReportSelection.report_id == report_id,
                ReportSelection.selection_type == "inspection_item",
                ReportSelection.selected.is_(True),
            )
        )
    )
    expected = set(
        db.scalars(
            select(TaskInspectionItem.id).where(
                TaskInspectionItem.task_id == world["task"].id
            )
        )
    )
    assert items == expected


@pytest.mark.parametrize(
    "role, expected",
    [
        ("viewer", 403),
        ("inspector", 403),
        ("engineer", 200),
        ("manager", 200),
    ],
)
def test_sources_expand_and_dry_run_use_report_generate(
    source_env, role, expected
):
    from app.models import ProjectMember

    db, owner, world, _admin_client = source_env
    actor = create_root_user_with_company(db, "DEMOB3ROLE")
    db.add(
        ProjectMember(
            project_id=world["project"].id,
            user_id=actor.id,
            role=role,
            created_by=owner.id,
            updated_by=owner.id,
        )
    )
    db.flush()
    client = _client(db, actor)
    base = f"/api/v1/projects/{world['project'].id}"
    response = client.get(f"{base}/report-preview/sources")
    assert response.status_code == expected, response.text
    for endpoint, extra in [
        ("reports:expand", {}),
        ("reports:batch-create", {"dry_run": True}),
    ]:
        response = client.post(
            f"{base}/{endpoint}",
            json={
                "task_ids": [str(world["task"].id)],
                **extra,
            },
        )
        assert response.status_code == expected, response.text


def _extra_sheet(db, actor, world, system_name):
    """用相同檢查表建立另一張已完成單，供跨系統分組及回滾測試。"""
    from datetime import UTC, datetime

    from app.models import TaskRequirementSnapshot
    from tests.sheet_fixtures import make_sheet_task

    task = make_sheet_task(
        project_id=world["project"].id,
        name="示範整張查驗單",
        system_name=system_name,
        status="COMPLETED",
        completed_at=datetime(2026, 12, 20, tzinfo=UTC),
        completed_by=actor.id,
        created_by=actor.id,
        updated_by=actor.id,
    )
    db.add(task)
    db.flush()
    item = TaskInspectionItem(
        task_id=task.id,
        project_id=world["project"].id,
        project_inspection_item_id=world[
            "task_item"
        ].project_inspection_item_id,
        item_status="COMPLETED",
        created_by=actor.id,
        updated_by=actor.id,
    )
    db.add(item)
    db.flush()
    db.add(
        TaskRequirementSnapshot(
            task_inspection_item_id=item.id,
            revision=1,
            source_standard_revision=1,
            title="示範檢查表",
            instruction="",
            created_by=actor.id,
            updated_by=actor.id,
        )
    )
    db.flush()
    return task


def test_batch_second_group_failure_rolls_back_everything(
    source_env, monkeypatch
):
    from app.models import IdempotencyRequest
    from app.services import report_batch

    db, actor, world, client = source_env
    extra = _extra_sheet(db, actor, world, "DEMO 第二系統")
    task_ids = [str(world["task"].id), str(extra.id)]
    db.commit()
    original = report_batch.create_draft
    calls = []

    def fail_second(*args, **kwargs):
        calls.append(True)
        if len(calls) == 2:
            raise RuntimeError("DEMO second group failure")
        return original(*args, **kwargs)

    monkeypatch.setattr(report_batch, "create_draft", fail_second)
    before = db.scalar(select(func.count()).select_from(Report))
    with pytest.raises(RuntimeError, match="DEMO second group failure"):
        client.post(
            f"/api/v1/projects/{world['project'].id}/reports:batch-create",
            json={
                "task_ids": task_ids,
                "group_by": ["system", "type"],
                "template_version_id": str(
                    world["report"].template_version_id
                ),
            },
            headers={"Idempotency-Key": str(uuid4())},
        )
    assert len(calls) == 2
    assert db.scalar(select(func.count()).select_from(Report)) == before
    assert db.scalar(select(func.count()).select_from(IdempotencyRequest)) == 0


def test_voided_photo_link_is_absent_from_sources_and_hash(source_env):
    """失效連結的照片不得進來源或雜湊；有效總覽的變動仍會被偵測。"""
    from datetime import UTC, datetime

    from app.models import EvidencePointLink
    from app.services.report_selection import (
        load_source_tree,
        save_report_selections,
    )

    db, actor, world, client = source_env
    project_id = world["project"].id
    url = f"/api/v1/projects/{project_id}/report-preview/sources"
    before = client.get(url)
    assert before.status_code == 200
    assert str(world["photo"].id) in {
        photo["id"] for photo in before.json()["items"][0]["photos"]
    }
    link = db.scalar(
        select(EvidencePointLink).where(
            EvidencePointLink.evidence_id == world["photo"].id,
        )
    )
    link.voided_at = datetime(2026, 12, 21, tzinfo=UTC)
    link.void_reason = "STANDARD_CHANGED"
    db.flush()
    after = client.get(url)
    assert after.status_code == 200, after.text
    ids = {photo["id"] for photo in after.json()["items"][0]["photos"]}
    assert str(world["overview"].id) in ids
    assert str(world["photo"].id) not in ids
    report_id = world["report"].id
    save_report_selections(
        db,
        report_id,
        actor.id,
        [
            {
                "selection_type": "inspection_item",
                "source_record_id": str(world["task_item"].id),
                "selected": True,
            }
        ],
    )
    baseline = load_source_tree(
        db, project_id, report_id=report_id
    ).revision_hash
    world["photo"].caption = "失效照片不再影響來源"
    db.flush()
    assert (
        load_source_tree(db, project_id, report_id=report_id).revision_hash
        == baseline
    )
    world["overview"].caption = "有效總覽仍須更新"
    db.flush()
    assert (
        load_source_tree(db, project_id, report_id=report_id).revision_hash
        != baseline
    )


def test_in_report_filters_do_not_mutate_frozen_source_tree(source_env):
    """NONE與ANY依有效引用切換；來源樹本身維持不可變。"""
    from app.services.report_selection import save_report_selections

    db, actor, world, client = source_env
    url = f"/api/v1/projects/{world['project'].id}/report-preview/sources"
    none = client.get(url, params={"in_report": "NONE"})
    assert none.status_code == 200, none.text
    assert len(none.json()["items"]) == 1
    any_before = client.get(url, params={"in_report": "ANY"})
    assert any_before.status_code == 200, any_before.text
    assert any_before.json()["items"] == []
    save_report_selections(
        db,
        world["report"].id,
        actor.id,
        [
            {
                "selection_type": "inspection_item",
                "source_record_id": str(world["task_item"].id),
                "selected": True,
            }
        ],
    )
    db.commit()
    any_after = client.get(url, params={"in_report": "ANY"})
    assert any_after.status_code == 200, any_after.text
    assert len(any_after.json()["items"]) == 1
    assert any_after.json()["items"][0]["report_refs"][0]["id"] == str(
        world["report"].id
    )
    none_after = client.get(url, params={"in_report": "NONE"})
    assert none_after.status_code == 200, none_after.text
    assert none_after.json()["items"] == []


@pytest.mark.parametrize("unavailable", ["missing", "inactive"])
def test_batch_unavailable_template_has_contract_error(
    source_env, unavailable
):
    """失效與不存在樣板皆回正式錯誤，且不留下批次草稿。"""
    from app.models import ReportTemplate, ReportTemplateVersion

    db, actor, world, client = source_env
    version_id = uuid4()
    if unavailable == "inactive":
        version_id = world["report"].template_version_id
        version = db.get(ReportTemplateVersion, version_id)
        template = db.get(ReportTemplate, version.template_id)
        template.active_version_id = None
    db.commit()
    before = db.scalar(select(func.count()).select_from(Report))
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:batch-create",
        json={
            "task_ids": [str(world["task"].id)],
            "template_version_id": str(version_id),
        },
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == "report.template_unavailable"
    assert db.scalar(select(func.count()).select_from(Report)) == before


def test_batch_group_limit_is_twenty_without_writes(source_env):
    """二十組可預覽，第二十一組被拒絕且完全不寫入。"""
    db, actor, world, client = source_env
    ids = [str(world["task"].id)]
    ids += [
        str(_extra_sheet(db, actor, world, f"DEMO {i}").id) for i in range(20)
    ]
    db.commit()
    before = db.scalar(select(func.count()).select_from(Report))
    url = f"/api/v1/projects/{world['project'].id}/reports:batch-create"
    body = {"group_by": ["system", "type"], "dry_run": True}
    allowed = client.post(url, json={**body, "task_ids": ids[:20]})
    assert allowed.status_code == 200, allowed.text
    assert len(allowed.json()["groups"]) == 20
    rejected = client.post(url, json={**body, "task_ids": ids})
    assert rejected.status_code == 422, rejected.text
    assert rejected.json()["error"]["code"] == "report.batch_too_large"
    assert db.scalar(select(func.count()).select_from(Report)) == before


@pytest.mark.parametrize("state", ["CLOSED", "ARCHIVED"])
def test_expand_is_readonly_but_report_writes_follow_lifecycle(
    source_env, state
):
    """唯讀展開不改報告；報告寫入在結案可用，封存一律拒絕。"""
    db, _actor, world, client = source_env
    project = world["project"]
    base = f"/api/v1/projects/{project.id}"
    project.lifecycle_state = state
    db.commit()
    before = {
        model: db.scalar(select(func.count()).select_from(model))
        for model in (Report, ReportSelection)
    }
    expanded = client.post(
        base + "/reports:expand",
        json={"task_ids": [str(world["task"].id)]},
    )
    assert expanded.status_code == 200, expanded.text
    assert expanded.json()["selections"]
    assert before == {
        model: db.scalar(select(func.count()).select_from(model))
        for model in before
    }
    for suffix, method, body in (
        ("/report-defaults", "PATCH", {}),
        (
            "/reports:batch-create",
            "POST",
            {
                "task_ids": [str(world["task"].id)],
                "dry_run": True,
            },
        ),
    ):
        response = client.request(method, base + suffix, json=body)
        if state == "ARCHIVED":
            assert response.status_code == 409, response.text
            assert response.json()["error"]["code"] == "project.archived"
        else:
            assert response.status_code == 200, response.text
