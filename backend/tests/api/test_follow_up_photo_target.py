"""改善照片的目標列在取得寫鎖後重驗（SHT 鎖序、CMV-R13）。

照片渲染期間，目標結果若被失效（例如標準變更），不得把照片掛上去。
HTTP 入口在渲染前已持有專案生命週期鎖，插不進這個空窗，所以直接呼叫服務
層，並在渲染當下用同一個交易失效目標。
"""

import hashlib
from uuid import uuid4

import pytest
from sqlalchemy import select, update

from app.api.errors import APIError
from app.db.clock import utc_now
from app.models import (
    Evidence,
    InspectionResult,
    ResultDeficiency,
    User,
)
from app.services.evidence_images import normalize_field_layer
from tests.api.test_evidence_upload import _jpeg
from tests.api.test_result_follow_ups import _completed_defects
from tests.api.test_results_write import _result_world


def test_target_voided_while_rendering_rejects_the_photo(
    db_session, make_client, monkeypatch, tmp_path
):
    from app.services import evidence as service

    world = _result_world(db_session, make_client)
    task_id, _ = _completed_defects(world, db_session, monkeypatch, tmp_path)
    deficiency = db_session.scalars(
        select(ResultDeficiency).where(ResultDeficiency.task_id == task_id)
    ).first()
    result = db_session.get(InspectionResult, deficiency.result_id)
    uploader = db_session.get(User, world["admin_user"].id)
    image = _jpeg()
    before = len(db_session.scalars(select(Evidence)).all())
    original = service.render_office
    fired = []

    def render(*args):
        # 渲染期間目標結果被失效（同一個交易，等同標準變更）。
        db_session.execute(
            update(InspectionResult)
            .where(InspectionResult.id == result.id)
            .values(voided_at=utc_now(), void_reason="STANDARD_CHANGED")
        )
        fired.append(True)
        return original(*args)

    monkeypatch.setattr(service, "render_office", render)
    with pytest.raises(APIError) as raised:
        service.upload_evidence(
            db_session,
            task_id=task_id,
            upload_key=uuid4(),
            sha256=hashlib.sha256(image).hexdigest(),
            item_id=result.task_inspection_item_id,
            is_overview=False,
            point_ids=[],
            caption=None,
            captured_at=None,
            field_edit=None,
            layer=normalize_field_layer({}),
            capture_source="library",
            content=image,
            uploader=uploader,
            follow_up_result_id=result.id,
            deficiency_id=deficiency.id,
        )
    assert fired == [True]
    assert raised.value.status_code == 422
    assert raised.value.code.value == (
        "inspection_result.follow_up_target_invalid"
    )
    db_session.rollback()
    assert len(db_session.scalars(select(Evidence)).all()) == before
