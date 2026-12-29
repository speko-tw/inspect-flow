"""#1259：個別項次、判定、照片與註記的收錄範圍。

使用者刻意取消的內容，經過重新查核、出新版與重產後都要維持原樣；
不符合沒有收錄時要說得出來。每個情境都走正式 API 並產出 DOCX。
"""

from io import BytesIO
from uuid import UUID, uuid4

import pytest
from docx import Document
from sqlalchemy import select

from app.db.clock import utc_now
from app.models import (
    EvidencePointLink,
    InspectionResult,
    ReportSelection,
    ResultMeasurement,
    TaskRequirementSnapshot,
    TaskSnapshotMeasurementField,
    TaskSnapshotPoint,
)
from app.services import report_issuance as issuance
from tests.api.test_report_source_drift import (
    _add_photo,
    _audit,
    _generate,
    _preview_facts,
    _save,
    _status,
)
from tests.api.test_report_source_drift import env as env
from tests.api.test_report_source_drift import named_issuer as named_issuer


def _add_point(env, sequence: int, outcome: str = "PASS") -> dict:
    """在目前標準補一個已作答的項次，帶一個實測值。"""
    world, db = env["world"], env["db"]
    snapshot = db.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id
            == world["task_item"].id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    point = TaskSnapshotPoint(
        snapshot_id=snapshot.id,
        source_point_id=uuid4(),
        sequence=sequence,
        title=f"第 {sequence} 個項次",
        instruction="DEMO 檢查內容",
        **_audit(env),
    )
    db.add(point)
    db.flush()
    return {"point": point, **_answer(env, point, 1, outcome)}


def _answer(env, point, revision: int, outcome: str) -> dict:
    """填寫一個項次；不符合要有嚴重度與說明。"""
    world, db = env["world"], env["db"]
    result = InspectionResult(
        project_id=world["project"].id,
        task_id=world["task"].id,
        task_inspection_item_id=world["task_item"].id,
        source_point_id=point.source_point_id,
        snapshot_revision=revision,
        outcome=outcome,
        severity="SEVERE" if outcome == "FAIL" else None,
        comment="DEMO 缺失說明" if outcome == "FAIL" else None,
        filled_by_snapshot={"name_zh": env["user"].name_zh},
        judged_by_snapshot={"name_zh": env["user"].name_zh},
        **_audit(env),
    )
    db.add(result)
    db.flush()
    field = db.scalar(
        select(TaskSnapshotMeasurementField).where(
            TaskSnapshotMeasurementField.point_id == point.id
        )
    )
    if field is None:
        field = TaskSnapshotMeasurementField(
            point_id=point.id,
            source_field_id=uuid4(),
            name="DEMO 讀值",
            field_type="number",
            unit="mm",
            sort_order=0,
            **_audit(env),
        )
        db.add(field)
        db.flush()
    measurement = ResultMeasurement(
        result_id=result.id,
        source_field_id=field.source_field_id,
        value=f"{point.sequence}.{revision}",
        unit="mm",
        **_audit(env),
    )
    db.add(measurement)
    db.flush()
    return {"result": result, "measurement": measurement}


def _link(env, photo, point) -> None:
    env["db"].add(
        EvidencePointLink(
            evidence_id=photo.id,
            source_point_id=point.source_point_id,
            **_audit(env),
        )
    )
    env["db"].flush()


def _recheck(env, outcomes: list[str], photos: int = 0) -> list[dict]:
    """重新查核並完成：項次、結果與照片全部換成新的一列。"""
    world, db = env["world"], env["db"]
    now = utc_now()
    item = world["task_item"]
    old = db.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == item.id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    old_points = db.scalars(
        select(TaskSnapshotPoint)
        .where(TaskSnapshotPoint.snapshot_id == old.id)
        .order_by(TaskSnapshotPoint.sequence)
    ).all()
    old.is_current = False
    old.superseded_reason = "STANDARD_CHANGED"
    old.superseded_at = now
    for result in db.scalars(
        select(InspectionResult).where(
            InspectionResult.task_inspection_item_id == item.id,
            InspectionResult.voided_at.is_(None),
        )
    ):
        result.voided_at = now
        result.void_reason = "STANDARD_CHANGED"
    for photo in (world["overview"], world["photo"]):
        if photo.voided_at is None:
            photo.voided_at = now
            photo.void_reason = "STANDARD_CHANGED"
    db.flush()
    snapshot = TaskRequirementSnapshot(
        task_inspection_item_id=item.id,
        revision=old.revision + 1,
        source_standard_revision=old.revision + 1,
        title=old.title,
        instruction=old.instruction,
        **_audit(env),
    )
    db.add(snapshot)
    db.flush()
    fresh = []
    for source, outcome in zip(old_points, outcomes, strict=True):
        point = TaskSnapshotPoint(
            snapshot_id=snapshot.id,
            source_point_id=source.source_point_id,
            sequence=source.sequence,
            title=source.title,
            instruction=source.instruction,
            **_audit(env),
        )
        db.add(point)
        db.flush()
        for field in db.scalars(
            select(TaskSnapshotMeasurementField).where(
                TaskSnapshotMeasurementField.point_id == source.id
            )
        ):
            db.add(
                TaskSnapshotMeasurementField(
                    point_id=point.id,
                    source_field_id=field.source_field_id,
                    name=field.name,
                    field_type=field.field_type,
                    unit=field.unit,
                    sort_order=0,
                    **_audit(env),
                )
            )
        db.flush()
        fresh.append(
            {
                "point": point,
                **_answer(env, point, snapshot.revision, outcome),
            }
        )
    for index in range(photos):
        _add_photo(env, overview=index == 0, caption=f"重查照片 {index}")
    db.commit()
    return fresh


def _first(env) -> dict:
    """預設世界的第 1 個項次。"""
    world = env["world"]
    return {
        "point": world["point"],
        "result": world["result"],
        "measurement": world["measurement"],
    }


def _rows(env, *points: dict, photos=()) -> list[tuple[str, object, bool]]:
    """收錄整個項目與列出的項次、照片；取消的另行附加。"""
    rows = [("inspection_item", env["world"]["task_item"].id, True)]
    for entry in points:
        rows += [
            ("inspection_point", entry["point"].id, True),
            ("result", entry["result"].id, True),
            ("measurement", entry["measurement"].id, True),
        ]
    for photo in photos:
        rows += [
            ("evidence", photo.id, True),
            ("evidence_caption", photo.id, True),
        ]
    return rows


def _saved(env, rows) -> None:
    response = _save(env, rows)
    assert response.status_code == 200, response.text


def _states(detail: dict) -> dict[tuple[str, str], bool]:
    return {
        (row["selection_type"], row["source_record_id"]): row["selected"]
        for row in detail["selections"]
    }


def _keys(rows: list[dict]) -> set[tuple[str, str]]:
    return {(row["selection_type"], row["source_record_id"]) for row in rows}


def _omitted(detail: dict) -> list[dict]:
    return [
        issue
        for issue in detail["selection_issues"]
        if issue["kind"] == "nonconforming_omitted"
    ]


# --- 沒有收錄的不符合：依目前來源與已存勾選推導，只提醒不阻擋 --------------


@pytest.mark.parametrize("excluded", ["point", "result"])
def test_an_omitted_nonconforming_judgment_is_always_reported(env, excluded):
    """取消不符合的項次，或只取消它的判定，都要一直說得出來。"""
    second = _add_point(env, 2, "FAIL")
    rows = _rows(env, _first(env))
    if excluded == "point":
        rows.append(("inspection_point", second["point"].id, False))
    else:
        rows += [
            ("inspection_point", second["point"].id, True),
            ("result", second["result"].id, False),
            ("measurement", second["measurement"].id, False),
        ]
    _saved(env, rows)

    issues = _omitted(_status(env))

    assert len(issues) == 1
    assert issues[0]["blocking"] is False
    assert issues[0]["count"] == 1
    assert "1 個不符合沒有收錄" in issues[0]["message"]
    assert "檢查項目 2" in issues[0]["message"]
    # 只提醒：照常產生，成品不印警示（RPT-R03）。
    assert _generate(env).status_code == 200
    text = _preview_facts(env)["text"]
    assert "沒有收錄" not in text
    assert "DEMO 缺失說明" not in text
    assert len(_omitted(_status(env))) == 1


def test_a_collected_nonconforming_judgment_is_not_reported(env):
    second = _add_point(env, 2, "FAIL")
    _saved(env, _rows(env, _first(env), second))
    assert _omitted(_status(env)) == []


def test_a_deliberately_omitted_point_judged_fail_later_is_reported(env):
    """取消當時符合、重新查核後改判不符合：不必重開挑選也看得到。"""
    second = _add_point(env, 2, "PASS")
    _saved(
        env,
        [
            *_rows(env, _first(env)),
            ("inspection_point", second["point"].id, False),
        ],
    )
    assert _generate(env).status_code == 200
    assert _omitted(_status(env)) == []

    _recheck(env, ["PASS", "FAIL"])
    detail = _status(env)

    assert "檢查項目 2" in _omitted(detail)[0]["message"]
    # 沒有收錄照片時不會被擋回挑選，直接重產也要保留提醒。
    assert _generate(env).status_code == 200
    detail = _status(env)
    assert detail["status"] == "PENDING_ISSUE"
    assert "檢查項目 2" in _omitted(detail)[0]["message"]
    assert "第 2 個項次" not in _preview_facts(env)["text"]
    changed = [
        issue
        for issue in detail["selection_issues"]
        if issue["kind"] == "judgment_changed"
    ]
    assert changed[0]["blocking"] is False
    assert "檢查項目 2" in changed[0]["message"]
    assert "符合" in changed[0]["message"]
    assert "不符合" in changed[0]["message"]


# --- 重新查核後，刻意取消的保持取消 ----------------------------------------


def test_detail_returns_selections_mapped_to_the_current_sources(
    env, monkeypatch, named_issuer
):
    """重開挑選與出新版拿到同一份勾選，識別都是目前來源的識別。"""
    pdf = b"%PDF-1.7\nDEMO\n%%EOF"
    monkeypatch.setattr(
        issuance, "convert_docx_to_pdf", lambda *args, **kwargs: pdf
    )
    monkeypatch.setattr(
        issuance,
        "_prepare_photos",
        lambda *args: ({}, {}),
    )
    second, third = _add_point(env, 2), _add_point(env, 3)
    _saved(
        env,
        [
            *_rows(env, _first(env)),
            ("inspection_point", second["point"].id, False),
            ("inspection_point", third["point"].id, True),
            ("result", third["result"].id, False),
            ("measurement", third["measurement"].id, False),
        ],
    )
    assert _generate(env).status_code == 200

    fresh = _recheck(env, ["PASS", "PASS", "PASS"], photos=2)
    detail = _status(env)

    expected = {
        ("inspection_item", str(env["world"]["task_item"].id)): True,
        ("inspection_point", str(fresh[0]["point"].id)): True,
        ("result", str(fresh[0]["result"].id)): True,
        ("measurement", str(fresh[0]["measurement"].id)): True,
        ("inspection_point", str(fresh[1]["point"].id)): False,
        ("inspection_point", str(fresh[2]["point"].id)): True,
        ("result", str(fresh[2]["result"].id)): False,
        ("measurement", str(fresh[2]["measurement"].id)): False,
    }
    assert _states(detail) == expected
    review = detail["selection_review"]
    assert review["not_collected"] == []
    # 重新查核補拍的照片才是新增；已收錄項次換列不算。
    assert {kind for kind, _ in _keys(review["new_sources"])} == {"evidence"}
    assert len(review["new_sources"]) == 2
    # 項次 2 隨上層取消，判定沒有自己的取消紀錄，畫面才能勾回來。
    assert ("result", str(fresh[1]["result"].id)) not in _states(detail)

    # 另一條路：先核發，再由核發版出新版，拿到的勾選要一樣。
    assert _generate(env).status_code == 200
    issued = named_issuer.post(
        f"{env['base']}:issue",
        json={"expected_snapshot_id": _status(env)["snapshot_id"]},
    )
    assert issued.status_code == 200, issued.text
    revised = named_issuer.post(
        f"{env['base']}:revise", json={"previous_sent": False}
    )
    assert revised.status_code == 201, revised.text
    base = env["base"].rsplit("/", 1)[0]
    other = env["client"].get(f"{base}/{revised.json()['report_id']}").json()
    assert _states(other) == expected
    assert other["selection_review"] == review


def test_new_content_is_told_apart_from_deliberate_omissions(env):
    """新項次、舊勾選沒列的內容與刻意取消，三種要分得開。"""
    second = _add_point(env, 2)
    world = env["world"]
    # 舊資料可能整列不送；早就存在而沒列的，視為刻意不收。
    _saved(
        env,
        [
            ("inspection_item", world["task_item"].id, True),
            ("inspection_point", world["point"].id, True),
            ("result", world["result"].id, True),
            ("measurement", world["measurement"].id, True),
            ("inspection_point", second["point"].id, False),
            ("evidence", world["overview"].id, True),
        ],
    )
    third = _add_point(env, 3)
    env["db"].commit()

    review = _status(env)["selection_review"]

    assert _keys(review["not_collected"]) == {
        ("evidence", str(world["photo"].id)),
        ("evidence_caption", str(world["overview"].id)),
    }
    assert _keys(review["new_sources"]) == {
        ("inspection_point", str(third["point"].id)),
        ("result", str(third["result"].id)),
        ("measurement", str(third["measurement"].id)),
    }


def test_judgment_changes_name_the_point_and_both_outcomes(env):
    second = _add_point(env, 2, "FAIL")
    _saved(env, _rows(env, _first(env), second))
    fresh = _recheck(env, ["PASS", "PASS"])

    review = _status(env)["selection_review"]

    assert review["judgment_changes"] == [
        {
            "point_id": str(fresh[1]["point"].id),
            "before": "FAIL",
            "after": "PASS",
        }
    ]
    # 重新確認挑選後，新的判定就是使用者看過的，不再提示。
    _saved(env, _rows(env, *fresh))
    assert _status(env)["selection_review"]["judgment_changes"] == []


# --- 變動說明：收錄範圍的取捨不是來源變動 ----------------------------------


def _rename(env, name: str) -> None:
    detail = _status(env)
    response = env["client"].patch(
        f"{env['base']}/form",
        json={
            "expected_form_revision": detail["form_revision"],
            "name": name,
        },
    )
    assert response.status_code == 200, response.text


def _without_photo(env) -> list[tuple[str, object, bool]]:
    world = env["world"]
    return [
        *_rows(env, _first(env), photos=[world["overview"]]),
        ("evidence", world["photo"].id, False),
    ]


def test_renaming_does_not_report_a_cancelled_photo_as_new(env):
    """取消照片後只改名稱：只說名稱改了，不說多了一張照片。"""
    _saved(env, _without_photo(env))
    assert _generate(env).status_code == 200
    _rename(env, "DEMO 新名稱")
    assert _status(env)["changes"] == ["報告名稱已修改。"]


def test_a_really_new_photo_is_still_reported(env):
    _saved(env, _without_photo(env))
    assert _generate(env).status_code == 200
    _add_photo(env, caption="真的新增")
    env["db"].commit()
    lines = [x for x in _status(env)["changes"] if "照片" in x]
    assert lines == ["「合成查核項目」新增了 1 張照片。"]


def test_changing_the_scope_is_not_described_as_a_source_change(env):
    """取消判定、照片與項次後存檔：說收錄範圍改了，不說查核結果改了。"""
    second = _add_point(env, 2)
    world = env["world"]
    photos = [world["overview"], world["photo"]]
    _saved(env, _rows(env, _first(env), second, photos=photos))
    assert _generate(env).status_code == 200
    _saved(
        env,
        [
            *_rows(env, photos=[world["overview"]]),
            ("inspection_point", world["point"].id, True),
            ("result", world["result"].id, False),
            ("measurement", world["measurement"].id, False),
            ("inspection_point", second["point"].id, False),
            ("evidence", world["photo"].id, False),
        ],
    )
    assert _status(env)["changes"] == ["收錄範圍已修改。"]


# --- 照片頁的結果欄 --------------------------------------------------------


def _photo_details(env, number: int) -> dict[str, str]:
    """讀出照片頁某一張照片右側的「標籤：內容」。"""
    from app.storage import LocalStorage

    env["db"].expire_all()
    key = UUID(env["report"].preview_docx_storage_key)
    with LocalStorage(env["storage_root"]).open(key) as stream:
        document = Document(BytesIO(stream.read()))
    for table in document.tables:
        for row in table.rows:
            lines = row.cells[-1].text.splitlines()
            if lines and lines[0] == f"照片 {number}":
                return dict(line.split("：", 1) for line in lines[1:])
    raise AssertionError(f"找不到照片 {number}")


def test_a_photo_of_a_point_without_judgment_is_not_an_overview(env):
    """只取消判定：項次照片的結果寫「只記錄」，總覽照片不印結果列。"""
    world = env["world"]
    photos = [world["overview"], world["photo"]]
    _saved(
        env,
        [
            *_rows(env, photos=photos),
            ("inspection_point", world["point"].id, True),
            ("result", world["result"].id, False),
            ("measurement", world["measurement"].id, False),
        ],
    )
    assert _generate(env).status_code == 200
    overview, linked = _photo_details(env, 1), _photo_details(env, 2)
    assert (overview["涵蓋檢查項目"], overview.get("結果")) == ("總覽", None)
    assert (linked["涵蓋檢查項目"], linked["結果"]) == (
        "1 合成項次",
        "只記錄",
    )


@pytest.mark.parametrize(
    ("omitted", "outcome", "text"),
    [
        (1, "PASS", "檢查項目 1 只記錄、檢查項目 2 符合"),
        (2, "PASS", "檢查項目 1 符合、檢查項目 2 只記錄"),
        (1, "FAIL", "檢查項目 1 只記錄、檢查項目 2 不符合"),
    ],
)
def test_a_shared_photo_keeps_each_judgment_in_point_order(
    env, omitted, outcome, text
):
    """一張照片連兩個項次、只收一個判定：依項次順序，沒收的寫「只記錄」。"""
    second = _add_point(env, 2, outcome)
    _link(env, env["world"]["photo"], second["point"])
    rows = _rows(env, photos=[env["world"]["photo"]])
    for number, entry in enumerate((_first(env), second), 1):
        rows += [
            ("inspection_point", entry["point"].id, True),
            ("result", entry["result"].id, number != omitted),
            ("measurement", entry["measurement"].id, number != omitted),
        ]
    _saved(env, rows)
    assert _generate(env).status_code == 200
    details = _photo_details(env, 1)
    assert details["涵蓋檢查項目"] == "1 合成項次、2 第 2 個項次"
    assert details["結果"] == text
    assert "總覽" not in details["結果"]


# --- 事後補上的註記 --------------------------------------------------------


def test_a_caption_added_later_is_collected_unless_cancelled(env):
    """沒有文字時也存註記的選擇，之後補上的文字才不會靜默漏掉。"""
    world = env["world"]
    world["photo"].caption = None
    world["overview"].caption = None
    env["db"].commit()
    rows = [
        row
        for row in _rows(
            env, _first(env), photos=[world["overview"], world["photo"]]
        )
        if row[:2] != ("evidence_caption", world["overview"].id)
    ]
    _saved(env, [*rows, ("evidence_caption", world["overview"].id, False)])
    assert _generate(env).status_code == 200
    world["photo"].caption = "後補的註記"
    world["overview"].caption = "取消過的註記"
    env["db"].commit()
    assert _generate(env).status_code == 200
    text = _preview_facts(env)["text"]
    assert "後補的註記" in text
    assert "取消過的註記" not in text


def test_an_unselected_item_can_keep_its_own_cancellations(env):
    """項目沒收時，仍可存下個別取消；勾回項目才恢復得了原本的選擇。"""
    world = env["world"]
    before = len(_states(_status(env)))
    assert before
    second = _add_point(env, 2)
    env["db"].commit()
    response = _save(
        env,
        [
            ("inspection_item", world["task_item"].id, False),
            ("inspection_point", second["point"].id, False),
        ],
    )
    # 沒有任何收錄的項目仍然擋下，不會存成空報告。
    assert response.status_code == 422, response.text
    rows = env["db"].scalars(
        select(ReportSelection).where(
            ReportSelection.report_id == env["report"].id
        )
    )
    assert len(rows.all()) == before


# --- 專案概況的「可以出報告了」（#1253） ------------------------------------


def test_a_partly_collected_item_counts_as_reported(env):
    """只收一部分項次、判定與照片，成功產生後就不再提醒出報告。"""
    summary = f"/api/v1/projects/{env['world']['project'].id}/workflow-summary"

    def waiting() -> int:
        steps = env["client"].get(summary).json()["next_steps"]
        return next(x["count"] for x in steps if x["code"] == "create_report")

    second = _add_point(env, 2, "FAIL")
    env["db"].commit()
    assert waiting() == 1
    _saved(
        env,
        [
            *_rows(env, photos=[env["world"]["overview"]]),
            ("inspection_point", env["world"]["point"].id, True),
            ("result", env["world"]["result"].id, False),
            ("inspection_point", second["point"].id, False),
            ("evidence", env["world"]["photo"].id, False),
        ],
    )
    # 只存草稿不算，成功產生後才算。
    assert waiting() == 1
    assert _generate(env).status_code == 200
    assert waiting() == 0
