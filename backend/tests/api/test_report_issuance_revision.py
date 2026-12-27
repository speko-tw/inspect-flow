"""R4 複查後出新版：舊判定與照片不得靜默消失。"""

from hashlib import sha256
from io import BytesIO
from uuid import UUID

from sqlalchemy import select

from app.models import EvidenceVariant, ReportSelection
from app.storage import LocalStorage, get_storage_settings
from tests.api.test_report_issuance import _issue
from tests.api.test_report_issuance import pending as pending
from tests.api.test_report_source_drift import (
    _complete_again,
    _docx_facts,
    _recheck_and_complete,
)


def test_recheck_revision_maps_results_and_requires_photo_reselection(
    pending, db_session
):
    """未完成複查與失效照片均具體提示，重選後正式報告含新判定與照片。"""
    world, user, client, base, report_id = pending
    assert _issue(client, base).status_code == 200
    frozen = client.get(base + "/issued.docx").content
    storage = LocalStorage(get_storage_settings().root)
    with storage.open(world["variants"][0].storage_key) as source:
        image = source.read()
    env = {"world": world, "db": db_session, "user": user}
    _recheck_and_complete(env)
    db_session.commit()
    revised = client.post(base + ":revise", json={"previous_sent": False})
    assert revised.status_code == 201, revised.text
    assert any(
        issue["blocking"] and "待重查" in issue["message"]
        for issue in revised.json()["selection_issues"]
    )
    next_id = UUID(revised.json()["report_id"])
    next_base = base.rsplit("/", 1)[0] + f"/{next_id}"
    blocked = client.post(next_base + ":generate")
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] == "report.selection_outdated"
    fresh = _complete_again(env)
    for photo in (fresh["overview"], fresh["photo"]):
        variant = db_session.scalar(
            select(EvidenceVariant).where(
                EvidenceVariant.evidence_id == photo.id,
                EvidenceVariant.variant_type == "OFFICE",
            )
        )
        storage.restore(variant.storage_key, BytesIO(image))
        variant.sha256 = sha256(image).hexdigest()
        variant.byte_size = len(image)
    db_session.commit()
    blocked = client.post(next_base + ":generate")
    assert blocked.status_code == 409
    assert any("照片" in text for text in blocked.json()["error"]["details"])
    # 舊勾選依自然鍵對回目前判定與量測，不得留下失效的來源 ID。
    # 尚未重選的失效照片保留在資料庫，供詳情與產製守門持續提示。
    detail = client.get(next_base).json()
    saved = client.put(
        next_base + "/selections",
        json={
            "expected_form_revision": detail["form_revision"],
            "selections": [
                {
                    "selection_type": kind,
                    "source_record_id": str(identifier),
                    "selected": True,
                }
                for kind, identifier in (
                    ("inspection_item", world["task_item"].id),
                    ("inspection_point", env["pending_state"][1].id),
                    ("result", fresh["result"].id),
                    ("measurement", fresh["measurement"].id),
                    ("evidence", fresh["overview"].id),
                    ("evidence", fresh["photo"].id),
                )
            ],
        },
    )
    assert saved.status_code == 200, saved.text
    assert client.post(next_base + ":generate").status_code == 200
    assert _issue(client, next_base).status_code == 200
    facts = _docx_facts(client.get(next_base + "/issued.docx").content)
    assert "9.9" in facts["text"]
    assert "12.5" not in facts["text"]
    assert "符合" in facts["text"]
    assert facts["images"] == 2
    assert client.get(base + "/issued.docx").content == frozen
    db_session.expire_all()
    results = list(
        db_session.scalars(
            select(ReportSelection.source_record_id).where(
                ReportSelection.report_id == next_id,
                ReportSelection.selection_type == "result",
            )
        )
    )
    assert results == [fresh["result"].id]


def test_completed_recheck_revision_remaps_before_generation(
    pending, db_session
):
    """先完成複查才出新版：回應列失效照片，判定與量測直接對回目前 ID。"""
    world, user, client, base, report_id = pending
    assert _issue(client, base).status_code == 200
    env = {"world": world, "db": db_session, "user": user}
    _recheck_and_complete(env)
    fresh = _complete_again(env)
    revised = client.post(base + ":revise", json={"previous_sent": False})
    assert revised.status_code == 201, revised.text
    assert any(
        "照片" in issue["message"] and issue["blocking"]
        for issue in revised.json()["selection_issues"]
    )
    next_id = UUID(revised.json()["report_id"])
    db_session.expire_all()
    rows = {
        (row.selection_type, row.source_record_id)
        for row in db_session.scalars(
            select(ReportSelection).where(ReportSelection.report_id == next_id)
        )
    }
    assert ("result", fresh["result"].id) in rows
    assert ("measurement", fresh["measurement"].id) in rows
    assert ("result", world["result"].id) not in rows
    next_base = base.rsplit("/", 1)[0] + f"/{next_id}"
    assert client.post(next_base + ":generate").status_code == 409
