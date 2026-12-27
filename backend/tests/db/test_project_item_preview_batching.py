"""SHT-R48：批次摘要仍依單與受影響點位區分有效照片及歷史紀錄。"""

from uuid import UUID

from sqlalchemy import select

from app.db.clock import utc_now
from app.models import (
    EvidencePointLink,
    InspectionResult,
    ResultDraft,
    TaskSnapshotPoint,
)
from tests.db.test_checklist_sheet_apply import (
    add_records,
    create_checklist,
    current,
    patch_body,
    path,
    sheet,
)
from tests.db.test_checklist_sheet_apply import (
    db_session as db_session,
)
from tests.db.test_checklist_sheet_apply import (
    engine as engine,
)
from tests.db.test_checklist_sheet_apply import (
    make_client as make_client,
)
from tests.db.test_checklist_sheet_apply import (
    world as world,
)


def test_preview_token_scopes_batched_photos_and_preserves_voided_versions(
    world, db_session
):
    """跨單同來源點位不能串連；歷史結果與草稿版本仍屬摘要內容。"""
    item = create_checklist(world)
    p, q = [UUID(point["id"]) for point in item["inspection_points"]]
    first = UUID(sheet(world, item, "DEMO first")["id"])
    second = UUID(sheet(world, item, "DEMO second")["id"])
    first_photo = add_records(db_session, world, first, [p, q])
    second_photo = add_records(db_session, world, second, [p, q])
    voided_records = []
    for model in (InspectionResult, ResultDraft):
        row = db_session.scalars(
            select(model).where(
                model.task_id == first, model.source_point_id == p
            )
        ).one()
        row.voided_at = utc_now()
        row.void_reason = "STANDARD_CHANGED"
        voided_records.append(row)
    old_link = db_session.scalars(
        select(EvidencePointLink).where(
            EvidencePointLink.evidence_id == first_photo,
            EvidencePointLink.source_point_id == p,
        )
    ).one()
    old_link.voided_at = utc_now()
    old_link.void_reason = "STANDARD_CHANGED"
    # 同一提案對第一張單只改 p，對第二張單只改 q。
    for point in db_session.scalars(
        select(TaskSnapshotPoint).where(
            TaskSnapshotPoint.snapshot_id == current(db_session, second).id
        )
    ):
        point.title = (
            "DEMO changed p"
            if point.source_point_id == p
            else ("DEMO stale q")
        )
    db_session.commit()
    active_photo = add_records(
        db_session,
        world,
        first,
        [p],
        include_results=False,
        include_drafts=False,
    )
    body = patch_body(item)
    body["inspection_points"][0]["title"] = "DEMO changed p"
    url = f"{path(world)}/{item['id']}:preview-change"

    def token():
        response = world.office.post(url, json=body)
        assert response.status_code == 200, response.text
        affected = {
            UUID(row["id"]): {UUID(p["point_id"]) for p in row["points"]}
            for row in response.json()["open_sheets"]
        }
        assert affected == {first: {p}, second: {q}}
        return response.json()["preview_token"]

    baseline = token()
    # 第二張單的 p 有效連結與第一張單的 p 不得因來源 id 相同而串入。
    unrelated = db_session.scalars(
        select(EvidencePointLink).where(
            EvidencePointLink.evidence_id == second_photo,
            EvidencePointLink.source_point_id == p,
        )
    ).one()
    unrelated.voided_at = utc_now()
    unrelated.void_reason = "STANDARD_CHANGED"
    db_session.commit()
    assert token() == baseline

    active = db_session.scalars(
        select(EvidencePointLink).where(
            EvidencePointLink.evidence_id == active_photo,
            EvidencePointLink.source_point_id == p,
        )
    ).one()
    assert old_link.voided_at is not None
    assert active.voided_at is None
    active.voided_at = utc_now()
    active.void_reason = "STANDARD_CHANGED"
    db_session.commit()
    changed = token()
    assert changed != baseline

    for row, version_field in zip(
        voided_records, ("revision", "version"), strict=True
    ):
        assert row.voided_at is not None
        setattr(row, version_field, getattr(row, version_field) + 1)
        db_session.commit()
        latest = token()
        assert latest != changed
        changed = latest
