"""RPT-AC14／21：照片引用僅守門破壞性異動，正式副本維持不變。"""

from hashlib import sha256
from io import BytesIO

import pytest
from sqlalchemy import select

from app.api.errors import APIError
from app.models import EvidenceVariant, Report, ReportPhotoBlob
from app.services.evidence_images import default_layer
from app.services.evidence_office import edit_office, lock_photo
from app.services.report_references import is_issued_report_reference
from app.storage import LocalStorage, get_storage_settings
from tests.api.test_report_issuance import pending as pending
from tests.db.conftest import create_root_user_with_company, make_system_admin


def test_draft_does_not_lock_issued_and_superseded_do(pending, db_session):
    world, user, client, base, report_id = pending
    photo = world["overview"]
    assert is_issued_report_reference(db_session, photo) is False
    assert client.post(base + ":issue").status_code == 200
    db_session.expire_all()
    assert is_issued_report_reference(db_session, photo) is True
    with pytest.raises(APIError) as caught:
        lock_photo(db_session, photo.task_id, photo.id)
    assert caught.value.details == {"reason": "referenced_by_report"}
    db_session.rollback()
    revision = client.post(base + ":revise", json={})
    assert revision.status_code == 201
    next_base = base.rsplit("/", 1)[0] + "/" + revision.json()["report_id"]
    assert client.post(next_base + ":generate").status_code == 200
    assert client.post(next_base + ":issue").status_code == 200
    assert len(list(db_session.scalars(select(ReportPhotoBlob)))) == 1
    assert is_issued_report_reference(db_session, photo) is True


def test_manual_office_edit_keeps_issued_blob_and_cli_skips(
    pending, db_session, monkeypatch, capsys
):
    world, user, client, base, report_id = pending
    photo = world["overview"]
    storage = LocalStorage(get_storage_settings().root)
    office = world["variants"][0]
    with storage.open(office.storage_key) as src:
        source_bytes = src.read()
    photo.label_layer = dict(default_layer(), enabled=False)
    db_session.add(
        EvidenceVariant(
            evidence_id=photo.id,
            variant_type="FIELD",
            storage_key=storage.save(BytesIO(source_bytes)),
            content_type="image/jpeg",
            byte_size=len(source_bytes),
            sha256=sha256(source_bytes).hexdigest(),
            width=80,
            height=50,
            edit_params={},
            label_rule=None,
            created_by=user.id,
            updated_by=user.id,
        )
    )
    db_session.commit()
    # FIELD 與 label layer 屬來源，必須先重產才能核發。
    assert client.post(base + ":generate").status_code == 200
    assert client.post(base + ":issue").status_code == 200
    blob = db_session.scalar(select(ReportPhotoBlob))
    assert blob is not None
    frozen = client.get(base + "/issued.docx").content
    with storage.open(blob.storage_key) as src:
        assert src.read() == source_bytes
    photo_id, task_id, actor_id = photo.id, photo.task_id, user.id
    db_session.rollback()
    # 既有 maintenance 路徑與 web 共用 checker，跳過已核發引用。
    with pytest.raises(APIError) as caught:
        edit_office(
            db_session,
            task_id=task_id,
            photo_id=photo_id,
            operator_id=actor_id,
            raw={},
            maintenance=True,
            storage=storage,
        )
    assert caught.value.details == {"reason": "referenced_by_report"}
    db_session.rollback()
    edited = client.put(
        f"/api/v1/inspection-tasks/{task_id}/photos/{photo_id}/office-version",
        json={"brightness": 10},
    )
    assert edited.status_code == 200, edited.text
    db_session.expire_all()
    report = db_session.get(Report, report_id)
    assert report.status == "ISSUED"
    assert client.get(base + "/issued.docx").content == frozen
    with storage.open(blob.storage_key) as src:
        assert sha256(src.read()).hexdigest() == blob.sha256
    # main() 在沒有 web app 的獨立入口也必須重新註冊同一 checker。
    from app.cli import regenerate_office_versions as cli
    from app.services.evidence_office import register_report_reference_checker

    system = create_root_user_with_company(db_session, "R4SYSTEM")
    make_system_admin(system)
    world["photo"].voided_at = world["photo"].created_at
    world["photo"].void_reason = "STANDARD_CHANGED"
    db_session.commit()
    register_report_reference_checker(None)
    assert cli.main() == 0
    assert "Regenerated: 0; skipped locked: 2" in capsys.readouterr().out
    assert is_issued_report_reference(db_session, photo) is True
