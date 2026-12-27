"""#907 審查必修 1、4：來源改變後重產不得產出缺漏內容的報告。

每個情境都實際產出 DOCX 並檢查內容；不是只看狀態碼。
"""

import hashlib
from io import BytesIO
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from docx import Document
from PIL import Image
from sqlalchemy import select

from app.db.clock import utc_now
from app.models import (
    Evidence,
    EvidencePointLink,
    EvidenceVariant,
    InspectionResult,
    ReportSelection,
    ResultMeasurement,
    TaskRequirementSnapshot,
    TaskSnapshotMeasurementField,
    TaskSnapshotPoint,
)
from app.services import report_generation as generation
from app.services.report_docx_template import build_mvp_template
from app.services.report_selection import save_report_selections
from app.services.report_templates import (
    activate_template_version,
    create_template_version,
)
from app.storage import LocalStorage
from tests.api.test_report_records import _client
from tests.db.conftest import create_root_user_with_company, make_system_admin
from tests.services.test_report_selection import _world

_BUILTIN = build_mvp_template()


def _png() -> bytes:
    buffer = BytesIO()
    Image.new("RGB", (8, 8), "white").save(buffer, "PNG")
    return buffer.getvalue()


_PNG_SHA = hashlib.sha256(_png()).hexdigest()


def _docx_facts(content: bytes) -> dict:
    """取出 DOCX 的全部文字與嵌入圖片數。"""
    document = Document(BytesIO(content))
    text = "\n".join(
        node.text or ""
        for node in document.element.iter()
        if node.tag.endswith("}t")
    )
    images = sum(
        1 for node in document.element.iter() if node.tag.endswith("}blip")
    )
    return {"text": text, "images": images}


@pytest.fixture
def env(db_session, monkeypatch, tmp_path):
    """真實 DOCX 轉換以外的部分都用真的：樣板、渲染與快照。"""
    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )
    monkeypatch.setattr(
        generation,
        "read_global_template_docx",
        lambda *args, **kwargs: _BUILTIN,
    )
    monkeypatch.setattr(
        generation,
        "convert_docx_to_pdf",
        lambda _docx, *, preview: b"%PDF-1.7\nsynthetic\n%%EOF",
    )
    png = _png()
    monkeypatch.setattr(
        generation,
        "_read_photos",
        lambda _storage, view_model: {
            photo["office_sha256"]: png
            for item in view_model["inspection_items"]
            for photo in item["photos"]
        },
    )
    user = create_root_user_with_company(db_session, "DRIFT")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    for variant in world["variants"]:
        variant.sha256 = hashlib.sha256(png).hexdigest()
    report = world["report"]
    storage = LocalStorage(tmp_path / "storage")
    template, version = create_template_version(
        db_session,
        storage,
        name="DRIFT builtin",
        content=_BUILTIN,
        is_builtin=True,
        actor_id=user.id,
    )
    activate_template_version(
        db_session,
        template_id=template.id,
        version_id=version.id,
        actor_id=user.id,
    )
    report.template_version_id = version.id
    selections = _all_selections(world)
    save_report_selections(db_session, report.id, user.id, selections)
    db_session.commit()
    client = _client(db_session, user)
    base = f"/api/v1/projects/{world['project'].id}/reports/{report.id}"
    return {
        "db": db_session,
        "user": user,
        "world": world,
        "client": client,
        "base": base,
        "report": report,
        "storage_root": tmp_path / "storage",
    }


@pytest.fixture
def named_issuer(env):
    """具名核發客戶端，不改動來源異動情境原有的內建管理員。"""
    db = env["db"]
    user = create_root_user_with_company(db, "DEMONAMEDISSUER")
    user.is_admin = True
    db.commit()
    assert not user.is_system and user.name_zh
    return _client(db, user)


def _all_selections(world) -> list[dict]:
    """與挑選畫面相同：選取項目就展開全部項次、結果、量測與照片。"""
    rows = [("inspection_item", world["task_item"].id)]
    rows.append(("inspection_point", world["point"].id))
    rows.append(("result", world["result"].id))
    rows.append(("measurement", world["measurement"].id))
    for photo in (world["overview"], world["photo"]):
        rows.append(("evidence", photo.id))
        rows.append(("evidence_caption", photo.id))
    return [
        {"selection_type": kind, "source_record_id": ident, "selected": True}
        for kind, ident in rows
    ]


def _generate(env):
    response = env["client"].post(f"{env['base']}:generate")
    return response


def _preview_facts(env) -> dict:
    from app.storage import LocalStorage

    db = env["db"]
    db.expire_all()
    report = env["report"]
    db.refresh(report)
    storage = LocalStorage(env["storage_root"])
    with storage.open(UUID(report.preview_docx_storage_key)) as stream:
        return _docx_facts(stream.read())


def _audit(env) -> dict:
    return {"created_by": env["user"].id, "updated_by": env["user"].id}


def _add_photo(
    env, *, overview=False, linked=True, caption="新照片"
) -> Evidence:
    """模擬現場補拍：新增有效照片與內業版本，必要時連到項次。"""
    world, db = env["world"], env["db"]
    audit = _audit(env)
    evidence = Evidence(
        project_id=world["project"].id,
        task_id=world["task"].id,
        task_inspection_item_id=world["task_item"].id,
        snapshot_revision=1,
        upload_key=uuid4(),
        request_fingerprint=uuid4().hex * 2,
        is_overview=overview,
        caption=caption,
        uploader_snapshot={"name_zh": env["user"].name_zh},
        label_source={},
        **audit,
    )
    db.add(evidence)
    db.flush()
    db.add(
        EvidenceVariant(
            evidence_id=evidence.id,
            variant_type="OFFICE",
            storage_key=uuid4(),
            content_type="image/jpeg",
            byte_size=100,
            sha256=_PNG_SHA,
            width=10,
            height=10,
            edit_params={"rotation": 0},
            edited_by=env["user"].id,
            edited_at=utc_now(),
            label_rule={},
            **audit,
        )
    )
    if linked and not overview:
        db.add(
            EvidencePointLink(
                evidence_id=evidence.id,
                source_point_id=world["point"].source_point_id,
                **audit,
            )
        )
    db.flush()
    return evidence


def _correct_result(env, *, values: dict[UUID, str]) -> None:
    """模擬更正作答：同一筆結果，實測值整批刪除後以新 id 重建。"""
    world, db = env["world"], env["db"]
    db.query(ResultMeasurement).filter(
        ResultMeasurement.result_id == world["result"].id
    ).delete()
    for field_id, value in values.items():
        db.add(
            ResultMeasurement(
                result_id=world["result"].id,
                source_field_id=field_id,
                value=value,
                unit="mm",
                **_audit(env),
            )
        )
    world["result"].revision += 1
    db.flush()


def _recheck_and_complete(env, *, outcome_value="9.9") -> None:
    """模擬標準修改後複查：快照升版、結果與照片作廢，現場重新完成。"""
    world, db = env["world"], env["db"]
    audit, now = _audit(env), utc_now()
    item = world["task_item"]
    old = db.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == item.id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    old_point = world["point"]
    old_field = db.scalar(
        select(TaskSnapshotMeasurementField).where(
            TaskSnapshotMeasurementField.point_id == old_point.id
        )
    )
    old.is_current = False
    old.superseded_reason = "STANDARD_CHANGED"
    old.superseded_at = now
    db.flush()
    snapshot = TaskRequirementSnapshot(
        task_inspection_item_id=item.id,
        revision=2,
        source_standard_revision=2,
        title=old.title,
        instruction=old.instruction,
        source_template_name=old.source_template_name,
        **audit,
    )
    db.add(snapshot)
    db.flush()
    point = TaskSnapshotPoint(
        snapshot_id=snapshot.id,
        source_point_id=old_point.source_point_id,
        sequence=1,
        title=old_point.title,
        instruction=old_point.instruction,
        **audit,
    )
    db.add(point)
    db.flush()
    db.add(
        TaskSnapshotMeasurementField(
            point_id=point.id,
            source_field_id=old_field.source_field_id,
            name=old_field.name,
            field_type=old_field.field_type,
            unit=old_field.unit,
            sort_order=0,
            **audit,
        )
    )
    old_result = world["result"]
    old_result.voided_at = now
    old_result.void_reason = "STANDARD_CHANGED"
    for photo in (world["overview"], world["photo"]):
        photo.voided_at = now
        photo.void_reason = "STANDARD_CHANGED"
    item.needs_reinspection = True
    item.item_status = "PENDING"
    db.flush()
    env["pending_state"] = (snapshot, point)
    env["fresh"] = {"outcome_value": outcome_value}


def _complete_again(env) -> dict:
    """現場重新作答、補拍並完成；回傳新建的結果、量測與照片。"""
    world, db = env["world"], env["db"]
    audit = _audit(env)
    snapshot, point = env["pending_state"]
    field = db.scalar(
        select(TaskSnapshotMeasurementField).where(
            TaskSnapshotMeasurementField.point_id == point.id
        )
    )
    result = InspectionResult(
        project_id=world["project"].id,
        task_id=world["task"].id,
        task_inspection_item_id=world["task_item"].id,
        source_point_id=point.source_point_id,
        snapshot_revision=snapshot.revision,
        outcome="PASS",
        filled_by_snapshot={"name_zh": env["user"].name_zh},
        judged_by_snapshot={"name_zh": env["user"].name_zh},
        **audit,
    )
    db.add(result)
    db.flush()
    measurement = ResultMeasurement(
        result_id=result.id,
        source_field_id=field.source_field_id,
        value=env["fresh"]["outcome_value"],
        unit="mm",
        **audit,
    )
    db.add(measurement)
    world["task_item"].item_status = "COMPLETED"
    world["task_item"].needs_reinspection = False
    db.flush()
    overview = _add_photo(env, overview=True, caption="複查總覽")
    photo = _add_photo(env, linked=True, caption="複查項次照片")
    db.commit()
    return {
        "result": result,
        "measurement": measurement,
        "overview": overview,
        "photo": photo,
    }


def test_first_generation_contains_result_measurement_and_photos(env):
    """基準：初次產生有判定、實測值與兩張照片。"""
    response = _generate(env)
    assert response.status_code == 200, response.text
    facts = _preview_facts(env)
    assert "12.5" in facts["text"]
    assert facts["images"] == 2


def test_partial_rpt_r03_selection_omits_result_measurement_and_photo(env):
    """RPT-R03：判定量測與照片可各自排除，真 DOCX 只留已選內容。"""
    world = env["world"]
    saved = _save(
        env,
        [
            ("inspection_item", world["task_item"].id, True),
            ("inspection_point", world["point"].id, True),
            ("result", world["result"].id, False),
            ("measurement", world["measurement"].id, False),
            ("evidence", world["overview"].id, True),
            ("evidence_caption", world["overview"].id, True),
            ("evidence", world["photo"].id, False),
            ("evidence_caption", world["photo"].id, False),
        ],
    )
    assert saved.status_code == 200, saved.text
    detail = env["client"].get(env["base"]).json()
    assert any(
        row["selection_type"] == "evidence_caption"
        and row["source_record_id"] == str(world["photo"].id)
        and row["selected"] is False
        for row in detail["selections"]
    )

    response = _generate(env)

    assert response.status_code == 200, response.text
    facts = _preview_facts(env)
    assert "12.5" not in facts["text"]
    assert "總覽註記" in facts["text"]
    assert "項次照片註記" not in facts["text"]
    assert facts["images"] == 1
    assert "照片 1" in facts["text"]
    assert "照片 2" not in facts["text"]


def test_shared_photo_only_labels_selected_point(env):
    """RPT-AC03：共用照片保留，但快照只標仍收錄的項次。"""
    world, db = env["world"], env["db"]
    snapshot = db.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id
            == world["task_item"].id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    second_point = TaskSnapshotPoint(
        snapshot_id=snapshot.id,
        source_point_id=uuid4(),
        sequence=2,
        title="不收錄的第二項次",
        instruction="此項次不放進報告",
        **_audit(env),
    )
    db.add(second_point)
    db.flush()
    db.add(
        EvidencePointLink(
            evidence_id=world["photo"].id,
            source_point_id=second_point.source_point_id,
            **_audit(env),
        )
    )
    db.flush()
    saved = _save(
        env,
        [
            ("inspection_item", world["task_item"].id, True),
            ("inspection_point", world["point"].id, True),
            ("inspection_point", second_point.id, False),
            ("result", world["result"].id, True),
            ("measurement", world["measurement"].id, True),
            ("evidence", world["overview"].id, True),
            ("evidence", world["photo"].id, True),
        ],
    )
    assert saved.status_code == 200, saved.text

    response = _generate(env)

    assert response.status_code == 200, response.text
    facts = _preview_facts(env)
    assert facts["images"] == 2
    assert "涵蓋檢查項目：1" in facts["text"]
    assert "涵蓋檢查項目：2" not in facts["text"]
    assert "照片 1" in facts["text"]
    assert "照片 2" in facts["text"]
    assert "不收錄的第二項次" not in facts["text"]


def test_recheck_blocks_until_completed_then_blocks_on_replaced_photos(env):
    """審查必修 1 的原始重現：複查完成後直接重產不得得到空白報告。"""
    assert _generate(env).status_code == 200
    _recheck_and_complete(env)
    env["db"].commit()
    pending = _generate(env)
    assert pending.status_code == 409, pending.text
    assert pending.json()["error"]["code"] == "report.selection_outdated"
    assert any("待重查" in text for text in pending.json()["error"]["details"])
    # 沒有留下失敗紀錄，舊預覽與檔案仍在。
    detail = env["client"].get(env["base"]).json()
    assert detail["last_attempt"]["status"] == "SUCCEEDED"
    _complete_again(env)
    blocked = _generate(env)
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] == "report.selection_outdated"
    assert any("照片" in text for text in blocked.json()["error"]["details"])
    # 舊預覽不動，也沒有被空白內容取代。
    assert "12.5" in _preview_facts(env)["text"]


def test_recheck_then_reselecting_current_source_regenerates_full_report(
    env,
):
    """回到挑選重新確認後，重產包含新的判定、實測值與新照片。"""
    assert _generate(env).status_code == 200
    _recheck_and_complete(env)
    fresh = _complete_again(env)
    selections = [
        ("inspection_item", env["world"]["task_item"].id),
        ("inspection_point", env["pending_state"][1].id),
        ("result", fresh["result"].id),
        ("measurement", fresh["measurement"].id),
        ("evidence", fresh["overview"].id),
        ("evidence", fresh["photo"].id),
    ]
    detail = env["client"].get(env["base"]).json()
    saved = env["client"].put(
        f"{env['base']}/selections",
        json={
            "expected_form_revision": detail["form_revision"],
            "selections": [
                {
                    "selection_type": kind,
                    "source_record_id": str(ident),
                    "selected": True,
                }
                for kind, ident in selections
            ],
        },
    )
    assert saved.status_code == 200, saved.text
    assert _generate(env).status_code == 200
    facts = _preview_facts(env)
    assert "9.9" in facts["text"]
    assert "12.5" not in facts["text"]
    assert facts["images"] == 2


def test_result_and_measurement_ids_are_remapped_after_correction(env):
    """更正會重建實測值 id；能對回同一欄位的要自動對回並寫回勾選。"""
    assert _generate(env).status_code == 200
    field_id = env["db"].scalar(
        select(TaskSnapshotMeasurementField.source_field_id).where(
            TaskSnapshotMeasurementField.point_id == env["world"]["point"].id
        )
    )
    _correct_result(env, values={field_id: "13.5"})
    env["db"].commit()
    response = _generate(env)
    assert response.status_code == 200, response.text
    facts = _preview_facts(env)
    assert "13.5" in facts["text"]
    assert "12.5" not in facts["text"]
    # 勾選已改寫成目前的量測 id；再產生一次仍然成功。
    env["db"].expire_all()
    current = env["db"].scalar(
        select(ResultMeasurement.id).where(
            ResultMeasurement.result_id == env["world"]["result"].id
        )
    )
    rows = (
        env["db"]
        .scalars(
            select(ReportSelection.source_record_id).where(
                ReportSelection.report_id == env["report"].id,
                ReportSelection.selection_type == "measurement",
            )
        )
        .all()
    )
    assert rows == [current]
    assert _generate(env).status_code == 200


def test_correction_that_adds_a_measurement_must_be_reconfirmed(env):
    """更正時新增量測：不得悄悄漏掉新的實測值，要求回到挑選確認。"""
    assert _generate(env).status_code == 200
    field_id = env["db"].scalar(
        select(TaskSnapshotMeasurementField.source_field_id).where(
            TaskSnapshotMeasurementField.point_id == env["world"]["point"].id
        )
    )
    _correct_result(env, values={field_id: "13.5", uuid4(): "7.7"})
    env["db"].commit()
    response = _generate(env)
    assert response.status_code == 409, response.text
    assert response.json()["error"]["code"] == "report.selection_outdated"
    assert any("新增" in text for text in response.json()["error"]["details"])
    assert "12.5" in _preview_facts(env)["text"]


def test_deleted_photo_blocks_and_new_photo_only_warns(env):
    """刪照片後重傳要擋；單純新增照片只提示，已收錄內容照常產生。"""
    assert _generate(env).status_code == 200
    extra = _add_photo(env, caption="之後補拍")
    env["db"].commit()
    # 新照片：提示但不擋；報告只含原本兩張。
    detail = env["client"].get(env["base"]).json()
    notes = [
        i for i in detail["selection_issues"] if i["kind"] == "new_photos"
    ]
    assert notes and notes[0]["blocking"] is False
    assert _generate(env).status_code == 200
    assert _preview_facts(env)["images"] == 2
    # 刪掉已收錄的照片後重傳：擋下並說明。
    world = env["world"]
    deleted_by = env["user"].id
    with env["db"].no_autoflush:
        world["photo"].deleted_at = utc_now()
        world["photo"].deleted_by = deleted_by
    env["db"].commit()
    del extra
    blocked = _generate(env)
    assert blocked.status_code == 409, blocked.text
    assert any("照片" in text for text in blocked.json()["error"]["details"])
    after = env["client"].get(env["base"]).json()
    assert any(
        i["kind"] == "photo_removed" and i["blocking"]
        for i in after["selection_issues"]
    )
    assert _preview_facts(env)["images"] == 2


def test_cleared_selection_cannot_be_saved_or_generated(env):
    """範圍清空：PUT 回 422；既有資料也不會因此產生出空報告。"""
    detail = env["client"].get(env["base"]).json()
    empty = env["client"].put(
        f"{env['base']}/selections",
        json={
            "expected_form_revision": detail["form_revision"],
            "selections": [],
        },
    )
    assert empty.status_code == 422, empty.text
    # 直接清掉資料庫列模擬舊資料：產生也要擋。
    env["db"].query(ReportSelection).filter(
        ReportSelection.report_id == env["report"].id
    ).delete()
    env["db"].commit()
    blocked = _generate(env)
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] == "report.selection_outdated"


def test_selection_change_while_generating_is_a_clear_conflict(env):
    """產生中改範圍回 409 並說明，不是 404。"""
    env["report"].status = "GENERATING"
    env["db"].commit()
    detail = env["client"].get(env["base"]).json()
    response = env["client"].put(
        f"{env['base']}/selections",
        json={
            "expected_form_revision": detail["form_revision"],
            "selections": [
                {
                    "selection_type": "inspection_item",
                    "source_record_id": str(env["world"]["task_item"].id),
                    "selected": True,
                }
            ],
        },
    )
    assert response.status_code == 409, response.text
    assert "產生中" in response.json()["error"]["details"][0]


def _status(env) -> dict:
    env["db"].expire_all()
    return env["client"].get(env["base"]).json()


def test_unrelated_changes_do_not_expire_the_preview(env):
    """#1145：改未勾選的項目，這份報告的預覽不過期。"""
    assert _generate(env).status_code == 200
    assert _status(env)["status"] == "PENDING_ISSUE"
    other = env["world"]["recheck_item"]
    env["db"].add(
        Evidence(
            project_id=env["world"]["project"].id,
            task_id=env["world"]["task"].id,
            task_inspection_item_id=other.id,
            snapshot_revision=1,
            upload_key=uuid4(),
            request_fingerprint="c" * 64,
            is_overview=True,
            caption="無關項目的照片",
            uploader_snapshot={"name_zh": env["user"].name_zh},
            label_source={},
            **_audit(env),
        )
    )
    other.item_status = "PENDING"
    env["db"].commit()
    detail = _status(env)
    assert detail["status"] == "PENDING_ISSUE"
    assert detail["preview_stale"] is False


def test_selected_content_change_expires_and_explains(env):
    """改已勾選內容必過期，並說明改了什麼；快照識別隨預覽回傳。"""
    assert _generate(env).status_code == 200
    first = _status(env)
    assert first["snapshot_sha256"] and first["snapshot_id"]
    assert first["generated_at"] and first["preview_counts"] == {
        "items": 1,
        "photos": 2,
    }
    env["world"]["result"].comment = "更正後的備註"
    env["db"].commit()
    detail = _status(env)
    assert detail["status"] == "EXPIRED"
    assert any("查核結果" in line for line in detail["changes"])
    # 預覽仍對應當時的快照。
    assert detail["snapshot_sha256"] == first["snapshot_sha256"]


def test_new_photo_on_selected_item_expires_and_prompts(env):
    """已勾選項目新增照片：預覽過期並提示，但不擋產生。"""
    assert _generate(env).status_code == 200
    _add_photo(env, caption="補拍")
    env["db"].commit()
    detail = _status(env)
    assert detail["status"] == "EXPIRED"
    assert any("新增了 1 張照片" in line for line in detail["changes"])
    assert any(i["kind"] == "new_photos" for i in detail["selection_issues"])


def test_shared_resolver_reports_voided_photos_and_missing_results(env):
    """共用的對回函式：作廢照片列為失效勾選，缺有效結果的項次擋下。"""
    from app.services.report_selection import resolve_report_selection

    assert _generate(env).status_code == 200
    world, db = env["world"], env["db"]
    world["result"].voided_at = utc_now()
    world["result"].void_reason = "STANDARD_CHANGED"
    world["overview"].voided_at = utc_now()
    world["overview"].void_reason = "STANDARD_CHANGED"
    db.commit()
    state = resolve_report_selection(db, env["report"])
    kinds = {issue.kind for issue in state.blocking}
    assert {"photo_removed", "missing_result"} <= kinds
    assert all(issue.item_title for issue in state.blocking)
    blocked = _generate(env)
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "report.selection_outdated"
    assert any("合成查核項目" in t for t in blocked.json()["error"]["details"])


def test_missing_photo_failure_names_item_and_point(env, monkeypatch):
    """照片讀不到：錯誤說明要逐張列出所屬項目與項次，不只是代碼。"""

    def broken(_storage, view_model):
        ids = tuple(
            photo["id"]
            for item in view_model["inspection_items"]
            for photo in item["photos"]
        )
        raise generation.ReportGenerationError("PHOTO_UNAVAILABLE", ids)

    monkeypatch.setattr(generation, "_read_photos", broken)
    response = _generate(env)
    assert response.status_code == 422, response.text
    photos = response.json()["error"]["details"]["photos"]
    labels = sorted(photo["label"] for photo in photos)
    assert labels == [
        "合成查核項目：檢查項目 1 的照片",
        "合成查核項目：總覽照片",
    ]


def test_unlinked_new_photo_is_not_described_as_added(env):
    """沒連到項次的照片本來就不收錄，變動說明不能寫成「新增」。"""
    assert _generate(env).status_code == 200
    _add_photo(env, linked=False, caption="沒連到項次")
    env["db"].commit()
    detail = _status(env)
    assert not any("新增了" in line for line in detail["changes"])
    assert all(i["kind"] != "new_photos" for i in detail["selection_issues"])


# --- 第 2 輪：刻意沒收的內容不得在來源改變後被當成「新增」 -----------------
# 只有直接呼叫 API 才存得出「沒勾」的列（畫面一次收整個項目），所以這裡
# 用 API 存範圍，再模擬複查，分辨「先前就有而使用者沒選」與「真的新增」。


def _save(env, rows: list[tuple[str, object, bool]]):
    detail = env["client"].get(env["base"]).json()
    return env["client"].put(
        f"{env['base']}/selections",
        json={
            "expected_form_revision": detail["form_revision"],
            "selections": [
                {
                    "selection_type": kind,
                    "source_record_id": str(ident),
                    "selected": selected,
                }
                for kind, ident, selected in rows
            ],
        },
    )


def _field_id(env):
    return env["db"].scalar(
        select(TaskSnapshotMeasurementField.source_field_id).where(
            TaskSnapshotMeasurementField.point_id == env["world"]["point"].id
        )
    )


def _add_new_point(env) -> None:
    """複查時標準新增了一個項次（來源項次是全新的）。"""
    snapshot, _point = env["pending_state"]
    env["db"].add(
        TaskSnapshotPoint(
            snapshot_id=snapshot.id,
            source_point_id=uuid4(),
            sequence=2,
            title="新增項次",
            instruction="新增項次",
            created_by=env["user"].id,
            updated_by=env["user"].id,
        )
    )
    env["db"].flush()


def _issue_kinds(env) -> list[str]:
    return [issue["kind"] for issue in _status(env)["selection_issues"]]


@pytest.mark.parametrize("shape", ["omitted", "unselected", "item_only"])
def test_unselected_content_is_not_new_after_a_recheck(env, shape):
    """沒收的項次、結果與實測值，複查換新列後仍是原本就有的內容。

    直接呼叫 API 時，沒收可能是「明列 selected=false」或「整列不送」，
    兩種都不能在複查後被當成新增而擋下。
    """
    world = env["world"]
    point, result, measurement = (
        world["point"].id,
        world["result"].id,
        world["measurement"].id,
    )
    rows = {
        "omitted": [
            ("inspection_item", world["task_item"].id, True),
            ("inspection_point", point, True),
            ("result", result, True),
        ],
        "unselected": [
            ("inspection_item", world["task_item"].id, True),
            ("inspection_point", point, True),
            ("result", result, True),
            ("measurement", measurement, False),
        ],
        "item_only": [("inspection_item", world["task_item"].id, True)],
    }[shape]
    assert _save(env, rows).status_code == 200
    _recheck_and_complete(env)
    _complete_again(env)
    assert "new_content" not in _issue_kinds(env)


def test_a_new_point_is_still_new_content(env):
    """真的新增的項次（先前沒有）仍要使用者確認，不能悄悄漏掉。"""
    world = env["world"]
    assert (
        _save(
            env,
            [
                ("inspection_item", world["task_item"].id, True),
                ("inspection_point", world["point"].id, True),
                ("result", world["result"].id, True),
                ("measurement", world["measurement"].id, True),
            ],
        ).status_code
        == 200
    )
    _recheck_and_complete(env)
    _add_new_point(env)
    _complete_again(env)
    assert "new_content" in _issue_kinds(env)


def test_a_measurement_for_a_new_field_is_still_new(env):
    """真的新增（先前沒有這個欄位的實測值）仍要使用者確認。"""
    world = env["world"]
    saved = _save(
        env,
        [
            ("inspection_item", world["task_item"].id, True),
            ("inspection_point", world["point"].id, True),
            ("result", world["result"].id, True),
            ("measurement", world["measurement"].id, False),
        ],
    )
    assert saved.status_code == 200, saved.text
    assert _generate(env).status_code == 200
    _correct_result(env, values={_field_id(env): "13.5", uuid4(): "7.7"})
    env["db"].commit()
    assert "new_content" in _issue_kinds(env)


def test_a_new_unlinked_photo_does_not_block_a_regenerate(env):
    """新照片只提示；刻意不收也不影響產生。"""
    world = env["world"]
    assert (
        _save(
            env,
            [
                ("inspection_item", world["task_item"].id, True),
                ("inspection_point", world["point"].id, True),
                ("result", world["result"].id, True),
                ("measurement", world["measurement"].id, True),
            ],
        ).status_code
        == 200
    )
    assert _generate(env).status_code == 200
    _add_photo(env, caption="之後補拍")
    env["db"].commit()
    assert _generate(env).status_code == 200
    assert "12.5" in _preview_facts(env)["text"]


# --- 第 2 輪：專用錯誤碼契約（畫面與後端共用同一份固定檔） -------------------

_CONTRACT = (
    Path(__file__).parents[3]
    / "frontend/src/admin/reports/fixtures/report-errors-contract.json"
)


def _envelope(response) -> dict:
    """只留畫面會用到的欄位：狀態碼、代碼、說明與欄位錯誤。"""
    error = response.json()["error"]
    return {
        "status": response.status_code,
        **{
            key: error[key]
            for key in ("code", "details", "fields")
            if key in error
        },
    }


def _put_selections(env, revision: int, rows=None):
    return env["client"].put(
        f"{env['base']}/selections",
        json={
            "expected_form_revision": revision,
            "selections": [
                {**row, "source_record_id": str(row["source_record_id"])}
                for row in (rows or _all_selections(env["world"]))
            ],
        },
    )


def _revision(env) -> int:
    return _status(env)["form_revision"]


def _real_errors(env) -> dict[str, dict]:
    """逐一觸發畫面要說明的錯誤，回傳後端實際的回應。"""
    client, base = env["client"], env["base"]
    found: dict[str, dict] = {}
    stale = _revision(env) + 5
    found["form_conflict"] = _envelope(
        client.patch(
            f"{base}/form",
            json={"expected_form_revision": stale, "name": "新名稱"},
        )
    )
    found["selection_conflict"] = _envelope(_put_selections(env, stale))
    numbering = {
        "prefix": "DEMO",
        "floor_range": "1F",
        "system_code": "",
        "document_type": "RPT",
    }
    found["numbering_conflict"] = _envelope(
        client.post(
            f"{base}/document-number:default",
            json={**numbering, "expected_form_revision": stale},
        )
    )
    found["document_number_too_long"] = _envelope(
        client.post(
            f"{base}/document-number:default",
            json={
                "prefix": "P" * 40,
                "floor_range": "F" * 40,
                "system_code": "S" * 40,
                "document_type": "T" * 20,
                "expected_form_revision": _revision(env),
            },
        )
    )
    # 只觸發編號衝突：新報告使用當下預設樣板，不帶舊草稿鎖定的版本。
    other = client.post(
        f"/api/v1/projects/{env['world']['project'].id}/reports",
        json={
            "task_ids": [str(env["world"]["task"].id)],
            "document_number": "DEMO-DUP-001",
        },
    )
    assert other.status_code == 201, other.text
    found["document_number_conflict"] = _envelope(
        client.patch(
            f"{base}/document-number",
            json={
                "document_number": "demo-dup-001",
                "expected_form_revision": _revision(env),
            },
        )
    )
    report = env["report"]
    report.status = "GENERATING"
    env["db"].commit()
    found["generating"] = _envelope(_put_selections(env, _revision(env)))
    report.status = "DRAFT"
    env["db"].commit()
    project = env["world"]["project"]
    project.lifecycle_state = "ARCHIVED"
    env["db"].commit()
    found["project_archived"] = _envelope(
        client.patch(
            f"{base}/form",
            json={
                "expected_form_revision": _revision(env),
                "name": "封存後",
            },
        )
    )
    project.lifecycle_state = "ACTIVE"
    env["db"].commit()
    assert _generate(env).status_code == 200
    _recheck_and_complete(env)
    env["db"].commit()
    found["selection_outdated"] = _envelope(_generate(env))
    # 產製期間才會出現的兩種失敗，封包由同一個函式組成（見
    # test_report_generation 對實際回應的逐字斷言）。
    for name, key in (
        ("source_changed", "SOURCE_CHANGED"),
        ("attempt_superseded", "ATTEMPT_SUPERSEDED"),
    ):
        failure = generation._failure_response(key, ())
        found[name] = {
            "status": failure.status_code,
            "code": failure.error_code.value,
            "details": failure.details,
        }
    return found


def test_frontend_error_contract_matches_real_backend_responses(env):
    """畫面測試用的錯誤回應必須逐字等於後端實際回應，兩邊才對得上。"""
    import json
    import os

    from app.api.errors import ErrorCode

    real = _real_errors(env)
    if os.environ.get("REPORT_CONTRACT_WRITE"):
        existing = (
            json.loads(_CONTRACT.read_text(encoding="utf-8"))
            if (_CONTRACT.exists())
            else {}
        )
        existing["errors"] = real
        _CONTRACT.parent.mkdir(parents=True, exist_ok=True)
        _CONTRACT.write_text(
            json.dumps(existing, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
    contract = json.loads(_CONTRACT.read_text(encoding="utf-8"))
    assert contract["errors"] == real
    codes = {code.value for code in ErrorCode}
    # 畫面有處理的代碼都必須真的存在於後端，改名或刪除會立刻擋下。
    assert set(contract["handled_codes"]) <= codes
    assert {entry["code"] for entry in real.values()} <= set(
        contract["handled_codes"]
    )


def test_numbering_too_long_names_the_field(env):
    response = env["client"].post(
        f"{env['base']}/document-number:default",
        json={
            "prefix": "P" * 40,
            "floor_range": "F" * 40,
            "system_code": "S" * 40,
            "document_type": "T" * 20,
            "expected_form_revision": _revision(env),
        },
    )
    assert response.status_code == 422, response.text
    error = response.json()["error"]
    assert error["code"] == "report.document_number_too_long"
    assert error["fields"][0]["path"] == "/document_number"


@pytest.mark.parametrize("state", ["CLOSED", "ARCHIVED"])
def test_report_page_follows_the_shared_project_state(env, state):
    """結案：可改表單、改範圍並產生；封存：全部拒絕並說明專案已封存。"""
    env["world"]["project"].lifecycle_state = state
    env["db"].commit()
    client, base = env["client"], env["base"]
    form = client.patch(
        f"{base}/form",
        json={"expected_form_revision": _revision(env), "name": "狀態測試"},
    )
    select = _put_selections(env, _revision(env) if state == "CLOSED" else 1)
    generate = _generate(env)
    read = client.get(base)
    assert read.status_code == 200
    if state == "CLOSED":
        assert form.status_code == 200, form.text
        assert select.status_code == 200, select.text
        assert generate.status_code == 200, generate.text
        return
    for response in (form, select, generate):
        assert response.status_code == 409, response.text
        assert response.json()["error"]["code"] == "project.archived"
    # 封存後什麼都沒有被改到。
    assert _status(env)["name"] != "狀態測試"


# --- 第 2 輪：範圍改變後的「新預設名稱」提示由詳情推導，且記得住 ---------


def test_new_default_name_survives_reload_and_keep_is_remembered(env):
    client, base, report = env["client"], env["base"], env["report"]
    detail = _status(env)
    default = detail["default_name"]
    assert detail["name_proposal"] is None
    # 舊的預設名稱已寫在報告上；範圍改變後預設變了，名稱仍是舊的。
    report.name_override = "舊的預設名稱"
    report.name_default_ack = "舊的預設名稱"
    env["db"].commit()
    detail = _status(env)
    assert detail["name"] == "舊的預設名稱"
    assert detail["name_proposal"] == default
    # 重新載入（再讀一次）仍在，不靠畫面狀態。
    assert _status(env)["name_proposal"] == default
    revision = detail["form_revision"]
    kept = client.patch(
        f"{base}/form",
        json={"expected_form_revision": revision, "keep_default_name": True},
    )
    assert kept.status_code == 200, kept.text
    # 只是記住決定：表單版次不變，預覽也不因此過期。
    assert kept.json()["form_revision"] == revision
    after = _status(env)
    assert after["name"] == "舊的預設名稱"
    assert after["name_proposal"] is None
    assert after["form_revision"] == revision


def test_applying_the_new_default_clears_the_proposal(env):
    report = env["report"]
    default = _status(env)["default_name"]
    report.name_override = "舊的預設名稱"
    report.name_default_ack = "舊的預設名稱"
    env["db"].commit()
    detail = _status(env)
    saved = env["client"].patch(
        f"{env['base']}/form",
        json={
            "expected_form_revision": detail["form_revision"],
            "name": default,
        },
    )
    assert saved.status_code == 200, saved.text
    assert _status(env)["name_proposal"] is None


def test_editing_the_name_counts_as_deciding(env):
    """使用者自己改了名稱，就不再為同一個預設追問。"""
    report = env["report"]
    report.name_override = "舊的預設名稱"
    report.name_default_ack = "舊的預設名稱"
    env["db"].commit()
    detail = _status(env)
    assert detail["name_proposal"] is not None
    saved = env["client"].patch(
        f"{env['base']}/form",
        json={
            "expected_form_revision": detail["form_revision"],
            "name": "我自己取的名稱",
        },
    )
    assert saved.status_code == 200, saved.text
    assert _status(env)["name_proposal"] is None


def test_range_change_remembers_the_default_of_a_legacy_report(env):
    """沒有記錄的舊報告：改範圍前先記住當時的預設，之後才分得出誰改了。"""
    report = env["report"]
    report.name_override = "自己取的名稱"
    report.name_default_ack = None
    env["db"].commit()
    detail = _status(env)
    assert detail["name_proposal"] is None
    saved = _put_selections(env, detail["form_revision"])
    assert saved.status_code == 200, saved.text
    env["db"].expire_all()
    env["db"].refresh(report)
    assert report.name_default_ack == detail["default_name"]
