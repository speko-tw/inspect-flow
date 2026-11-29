"""CMV T2：現場／內業作答表的 SELECT 數不隨項次增加。"""

from uuid import uuid4

from sqlalchemy import select

from app.models import (
    InspectionResult,
    ResultMeasurement,
    TaskSnapshotPoint,
)
from tests.api.query_count import select_count
from tests.api.test_results_write import _put, _result_world


def test_results_reads_batch_points_and_measurements(db_session, make_client):
    world = _result_world(db_session, make_client)
    assert _put(world, {"outcome": "PASS"}).status_code == 201
    prefix = f"/api/v1/inspection-tasks/{world['task_id']}"
    paths = [
        (world["field"], prefix.replace("/v1/", "/v1/field/") + "/results"),
        (world["admin"], prefix + "/results"),
    ]
    # 正向探針：兩個入口都有一筆實際結果且收集到 SELECT。
    small = []
    for client, path in paths:
        count, _ = select_count(client, path)
        assert count > 0
        small.append(count)
    result = db_session.scalar(select(InspectionResult))
    db_session.add(
        ResultMeasurement(
            result_id=result.id,
            source_field_id=uuid4(),
            value="3.30",
            unit="m",
            created_by=result.created_by,
            updated_by=result.updated_by,
        )
    )
    db_session.commit()
    for sequence in range(4, 104):
        point_id = uuid4()
        db_session.add(
            TaskSnapshotPoint(
                snapshot_id=world["snapshot"].id,
                source_point_id=point_id,
                sequence=sequence,
                title="批次點位",
                instruction="檢查",
                created_by=result.created_by,
                updated_by=result.updated_by,
            )
        )
        result_id = uuid4()
        db_session.add(
            InspectionResult(
                id=result_id,
                project_id=result.project_id,
                task_id=result.task_id,
                task_inspection_item_id=result.task_inspection_item_id,
                source_point_id=point_id,
                snapshot_revision=result.snapshot_revision,
                outcome="PASS",
                recorded_by_snapshot=result.recorded_by_snapshot,
                created_by=result.created_by,
                updated_by=result.updated_by,
            )
        )
        db_session.flush()
        db_session.add(
            ResultMeasurement(
                result_id=result_id,
                source_field_id=uuid4(),
                value="3.30",
                unit="m",
                created_by=result.created_by,
                updated_by=result.updated_by,
            )
        )
    db_session.commit()
    large = [select_count(client, path)[0] for client, path in paths]
    assert large == small
    print(f"CMV query counts: 3 -> 103 points: {small} -> {large}")
    response = world["field"].get(paths[0][1])
    assert len(response.json()["items"][0]["points"]) == 103
    assert (
        sum(
            point["result"] is not None
            for point in response.json()["items"][0]["points"]
        )
        == 101
    )
