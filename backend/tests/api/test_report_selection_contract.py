"""#1259：畫面摘要、送出的勾選、快照與 DOCX 四者一致。

案例檔由前端的 ``selectionModel.test.ts`` 產生並驗證「畫面＝送出」；
這裡拿同一份送出內容走真 API，驗「送出＝快照＝DOCX」，並確認重開時
讀回的勾選與提醒和畫面上看到的相同。
"""

import json
import re
from io import BytesIO
from pathlib import Path
from uuid import UUID

import pytest
from docx import Document
from sqlalchemy import select

from app.models import (
    ProjectInspectionItem,
    ReportSnapshot,
    TaskInspectionItem,
    TaskRequirementSnapshot,
)
from app.storage import LocalStorage
from tests.api.test_report_partial_selection import (
    _add_point,
    _first,
    _keys,
    _link,
    _omitted,
)
from tests.api.test_report_source_drift import (
    _add_photo,
    _audit,
    _generate,
    _save,
    _status,
)
from tests.api.test_report_source_drift import env as env

_CONTRACT = json.loads(
    (
        Path(__file__).parents[3]
        / "frontend/src/admin/reports/fixtures/report-selection-contract.json"
    ).read_text(encoding="utf-8")
)
_ITEM_A, _ITEM_B = _CONTRACT["items"]
_LABELS = {"PASS": "符合", "FAIL": "不符合", "NA": "不適用"}
# 測試資料的項次名稱：第 1 項來自共用資料，其餘由 `_add_point` 建立。
_FIRST_POINT_TITLE = "合成項次"


def _point_name(sequence: int) -> str:
    """RPT-R08：照片說明的涵蓋項次印「序號 名稱」。"""
    title = _FIRST_POINT_TITLE if sequence == 1 else f"第 {sequence} 個項次"
    return f"{sequence} {title}"


@pytest.fixture
def ids(env) -> dict[str, str]:
    """建立與案例檔相同結構的真資料，回傳案例代號 → 真識別。"""
    world, db = env["world"], env["db"]
    snapshot = db.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id
            == world["task_item"].id
        )
    )
    snapshot.title = _ITEM_A["title"]
    points = [_first(env)] + [
        _add_point(env, point["sequence"], point["judgment"])
        for point in _ITEM_A["points"][1:]
    ]
    found = {"a": world["task_item"].id}
    for number, entry in enumerate(points, 1):
        found[f"p{number}"] = entry["point"].id
        found[f"r{number}"] = entry["result"].id
        found[f"m{number}"] = entry["measurement"].id
    photos = {"total": world["overview"], "first": world["photo"]}
    for source in _ITEM_A["photos"]:
        photo = photos.get(source["id"])
        if photo is None:
            photo = _add_photo(env, linked=False)
            for point_id in source["point_ids"]:
                _link(env, photo, points[int(point_id[1:]) - 1]["point"])
        photo.caption = source["caption"]
        found[source["id"]] = photo.id
    found["b"] = _add_bare_item(env).id
    world["task_item"], owner = found_item(db, found["b"]), world["task_item"]
    bare = _add_photo(env, overview=True)
    world["task_item"] = owner
    bare.caption = _ITEM_B["photos"][0]["caption"]
    found["bare"] = bare.id
    db.commit()
    return {key: str(value) for key, value in found.items()}


def found_item(db, identifier) -> TaskInspectionItem:
    item = db.get(TaskInspectionItem, identifier)
    assert item is not None
    return item


def _add_bare_item(env) -> TaskInspectionItem:
    """來源本來沒有項次的已完成項目。"""
    world, db = env["world"], env["db"]
    source = ProjectInspectionItem(
        project_id=world["project"].id,
        sequence=99,
        title=_ITEM_B["title"],
        instruction="DEMO 說明",
        **_audit(env),
    )
    db.add(source)
    db.flush()
    item = TaskInspectionItem(
        task_id=world["task"].id,
        project_id=world["project"].id,
        project_inspection_item_id=source.id,
        item_status="COMPLETED",
        **_audit(env),
    )
    db.add(item)
    db.flush()
    db.add(
        TaskRequirementSnapshot(
            task_inspection_item_id=item.id,
            revision=1,
            source_standard_revision=1,
            title=source.title,
            instruction=source.instruction,
            **_audit(env),
        )
    )
    db.flush()
    return item


def _expected(entries: list[dict]) -> dict:
    """只看送出的勾選，算出報告裡應該有的內容。"""
    sent = {
        (row["selection_type"], row["source_record_id"])
        for row in entries
        if row["selected"]
    }
    result: dict = {"items": [], "points": [], "photos": []}
    photos_by_task: dict[str, list] = {}
    for item in _CONTRACT["items"]:
        if ("inspection_item", item["id"]) not in sent:
            continue
        result["items"].append(item["title"])
        task_photos = photos_by_task.setdefault(item["task_id"], [])
        judged = {}
        for point in item["points"]:
            if ("inspection_point", point["id"]) not in sent:
                continue
            judged[point["id"]] = (
                point["sequence"],
                _LABELS[point["judgment"]]
                if ("result", point["result_id"]) in sent
                else None,
            )
        result["points"] += judged.values()
        for photo in item["photos"]:
            if ("evidence", photo["id"]) not in sent:
                continue
            shown = [judged[x] for x in photo["point_ids"] if x in judged]
            task_photos.append(
                (
                    photo["overview"],
                    {
                        "項次": "、".join(_point_name(n) for n, _ in shown)
                        or "總覽",
                        "結果": (shown[0][1] or "只記錄")
                        if len(shown) == 1
                        else "、".join(
                            f"檢查項目 {n} {x or '只記錄'}" for n, x in shown
                        )
                        or None,
                        "註記": photo["caption"]
                        if ("evidence_caption", photo["id"]) in sent
                        else None,
                    },
                )
            )
    # RPT-R08：同張單的總覽先印，內部收錄節點不各印一份統計。
    result["photos"] = [
        values
        for task_photos in photos_by_task.values()
        for _, values in sorted(task_photos, key=lambda row: not row[0])
    ]
    result["sheet_count"] = len(photos_by_task)
    return result


def _document(env) -> dict:
    """讀真 DOCX：檢查表的項次與勾選的結果、合計、照片頁與圖片數。"""
    env["db"].expire_all()
    key = UUID(env["report"].preview_docx_storage_key)
    with LocalStorage(env["storage_root"]).open(key) as stream:
        document = Document(BytesIO(stream.read()))
    points, photos = [], []
    totals = [
        p.text for p in document.paragraphs if p.text.startswith("統計：")
    ]
    for table in document.tables:
        for row in table.rows:
            cells = row.cells
            if len(cells) == 6 and cells[0].text.isdigit():
                marked = [
                    label
                    for label in _LABELS.values()
                    if cells[4].text.startswith(label)
                ]
                points.append(
                    (int(cells[0].text), marked[0] if marked else None)
                )
            else:
                lines = cells[-1].text.splitlines()
                if lines and lines[0].startswith("照片 "):
                    values = dict(x.split("：", 1) for x in lines[1:])
                    photos.append(
                        {
                            "項次": values["涵蓋檢查項目"],
                            "結果": values.get("結果"),
                            "註記": values.get("註記"),
                        }
                    )
    images = sum(
        node.tag.endswith("}blip") for node in document.element.iter()
    )
    return {
        "points": points,
        "photos": photos,
        "images": images,
        "totals": totals,
    }


def test_screen_payload_snapshot_and_document_agree(env, ids):
    """逐案存檔、產生、讀回；同一份報告連續改範圍也不能互相影響。"""
    names = {value: key for key, value in ids.items()}
    for case in _CONTRACT["cases"]:
        name, summary = case["name"], case["summary"]
        saved = _save(
            env,
            [
                (
                    row["selection_type"],
                    ids[row["source_record_id"]],
                    row["selected"],
                )
                for row in case["entries"]
            ],
        )
        assert saved.status_code == 200, (name, saved.text)
        generated = _generate(env)
        assert generated.status_code == 200, (name, generated.text)

        want = _expected(case["entries"])
        detail = _status(env)
        snapshot = env["db"].get(ReportSnapshot, UUID(detail["snapshot_id"]))
        items = snapshot.data_snapshot_json["inspection_items"]
        points = [point for item in items for point in item["points"]]
        photos = [photo for item in items for photo in item["photos"]]
        assert {
            "items": len(items),
            "sheets": len({item["task_id"] for item in items}),
            "points": len(points),
            "judgments": sum(p["result"] is not None for p in points),
            "photos": len(photos),
        } == summary, name
        assert [item["title"] for item in items] == want["items"], name

        document = _document(env)
        assert document["points"] == want["points"], name
        assert document["photos"] == want["photos"], name
        assert document["images"] == summary["photos"], name
        judged = [label for _, label in want["points"]]
        assert len(document["totals"]) == want["sheet_count"], name
        for label in _LABELS.values():
            printed = 0
            for line in document["totals"]:
                match = re.search(rf"(?:：|、){label} (\d+)", line)
                assert match is not None, (name, label, line)
                printed += int(match.group(1))
            assert printed == judged.count(label), (name, label)

        recorded = sum(
            int(value)
            for line in document["totals"]
            for value in re.findall(r"只記錄 (\d+)", line)
        )
        assert recorded == judged.count(None), name
        assert sum(
            int(value)
            for line in document["totals"]
            for value in re.findall(
                r"(?:：|、)(?:符合|不符合|不適用|只記錄) (\d+)", line
            )
        ) == len(document["points"]), name

        # 重開：讀回的勾選與存進去的相同，提醒與畫面上的相同。
        assert {
            (row["selection_type"], names[row["source_record_id"]]): row[
                "selected"
            ]
            for row in detail["selections"]
        } == {
            (row["selection_type"], row["source_record_id"]): row["selected"]
            for row in case["entries"]
        }, name
        review = detail["selection_review"]
        assert not _keys(review["new_sources"]), name
        assert not _keys(review["not_collected"]), name
        assert [issue["message"] for issue in _omitted(detail)] == case[
            "omitted"
        ], name
