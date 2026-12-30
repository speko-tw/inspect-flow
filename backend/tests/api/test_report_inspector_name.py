"""#1264：報告「檢查人員」走真實端點驗收（KD-51、CMV-R22、RPT-R08）。

任務由現場端點開始、作答、上傳照片、完成，報告由報告端點產生並下載
DOCX；改名、停用與刪除帳號也走管理端點。不手動塞入檢查人員欄位。
"""

from __future__ import annotations

import shutil
import subprocess
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from docx import Document
from sqlalchemy import select

from app.models import (
    InspectionTask,
    ProjectInspectionPoint,
    Report,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
)
from app.services import report_generation as generation
from app.services import report_issuance as issuance
from app.services.report_pdf import _noto_font_installed
from app.services.report_selection import load_source_tree
from tests.api.result_payloads import not_applicable_result
from tests.api.test_completion_validation import _member_id
from tests.api.test_evidence_upload import _jpeg, _upload
from tests.api.test_inspection_planning_api import (
    _create_sheet,
    _planning_world,
)
from tests.api.test_results_write import _put

_PDF = b"%PDF-1.7\nDEMO\n%%EOF"
_NAMES = {
    "field_user": "示範查核員甲",
    "field_user_two": "示範查核員乙",
    "field_reader_user": "示範查核員丙",
}
_UNRECORDED = "（舊資料，未記錄）"


@pytest.fixture
def stub_pdf(monkeypatch):
    """多數案例只看 DOCX；PDF 轉換以固定輸出替代（真轉檔另有專用案例）。"""

    def pdf(*_args, **_kwargs):
        return _PDF

    monkeypatch.setattr(generation, "convert_docx_to_pdf", pdf)
    monkeypatch.setattr(issuance, "convert_docx_to_pdf", pdf)


def _world(db, make_client, monkeypatch, tmp_path, *, role="contractor"):
    """建立專案、成員與三項次的查核項目；專案角色決定任務的檢查層級。"""
    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )
    world = _planning_world(db, make_client)
    world["project"].company_role = role
    for key, name in _NAMES.items():
        world[key].name_zh = name
    for sequence in (2, 3):
        db.add(
            ProjectInspectionPoint(
                project_inspection_item_id=world["item"].id,
                sequence=sequence,
                title=f"項次 {sequence}",
                instruction="檢查",
                created_by=world["admin_user"].id,
                updated_by=world["admin_user"].id,
            )
        )
    db.commit()
    return world


def _complete_task(world, db, name, *, client_key="field", body=None):
    """以現場端點開始、作答、上傳照片並完成一筆任務，回傳任務 id。"""
    admin, client = world["admin"], world[client_key]
    task = _create_sheet(
        world,
        name,
        checklist_id=world["item"].id,
    )
    task_id = task["id"]
    assert (
        admin.post(f"/api/v1/inspection-tasks/{task_id}:dispatch").status_code
        == 200
    )
    started = client.post(f"/api/v1/inspection-tasks/{task_id}:start")
    assert started.status_code == 200, started.text
    task_item = db.scalar(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id == UUID(task_id)
        )
    )
    snapshot = db.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == task_item.id
        )
    )
    points = db.scalars(
        select(TaskSnapshotPoint)
        .where(TaskSnapshotPoint.snapshot_id == snapshot.id)
        .order_by(TaskSnapshotPoint.sequence)
    ).all()
    ctx = {"task_id": task_id, "field": client}
    for index, point in enumerate(points):
        outcome = (
            not_applicable_result("無法量測")
            if index == 2
            else {"outcome": "PASS"}
        )
        saved = _put(
            ctx, outcome, client=client, point_id=point.source_point_id
        )
        assert saved.status_code == 201, saved.text
    photo = _upload(
        ctx,
        task_id,
        task_item.id,
        [p.source_point_id for p in points[:2]],
        _jpeg(),
        uuid4(),
        client=client,
    )
    assert photo.status_code == 201, photo.text
    done = client.post(
        f"/api/v1/inspection-tasks/{task_id}:complete", json=body
    )
    assert done.status_code == 200, done.text
    return task_id


def _selections(db, project_id, task_ids=None):
    """取畫面讀到的來源樹，勾選全部可用的項目、項次、結果與實測值。"""
    chosen = []

    def add(kind, identifier):
        chosen.append(
            {
                "selection_type": kind,
                "source_record_id": identifier,
                "selected": True,
            }
        )

    for item in load_source_tree(db, project_id).items:
        if not item["eligible"]:
            continue
        if task_ids is not None and item["task_id"] not in task_ids:
            continue
        add("inspection_item", item["id"])
        for point in item["points"]:
            add("inspection_point", point["id"])
            result = point["result"]
            if result is not None:
                add("result", result["id"])
                for measurement in result["measurements"]:
                    add("measurement", measurement["id"])
    return chosen


def _generate(world, db, task_ids=None):
    response = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(db, world["project"].id, task_ids)},
    )
    assert response.status_code == 201, response.text
    report_id = response.json()["report_id"]
    return report_id, f"/api/v1/projects/{world['project'].id}/reports/" + (
        report_id
    )


def _info_by_task(docx: bytes) -> dict[str, dict[str, str]]:
    """依 RPT-R08 類型表頭讀分項名稱與檢查人員，保持逐張對應。"""
    name_labels = {"材料／設備名稱", "分項工程名稱", "測試對象"}
    found = {}
    for table in Document(BytesIO(docx)).tables:
        values = {}
        for row in table.rows:
            cells = []
            for cell in row.cells:
                if not cells or cells[-1]._tc is not cell._tc:
                    cells.append(cell)
            for label, value in zip(cells, cells[1:], strict=False):
                text = label.text.strip()
                if text in name_labels:
                    assert "分項名稱" not in values
                    values["分項名稱"] = value.text.strip()
                elif text == "檢查人員":
                    values[text] = value.text.strip()
        if "分項名稱" in values:
            assert "檢查人員" in values
            task_name = values["分項名稱"]
            assert task_name and task_name not in found
            found[task_name] = values
    assert found, "DOCX 必須包含現行類型表頭與逐張檢查人員"
    return found


def _inspector_text(world, base, task_name):
    docx = world["admin"].get(base + "/preview.docx")
    assert docx.status_code == 200, docx.text
    return _info_by_task(docx.content)[task_name]["檢查人員"]


def _field_inspector(world, task_id):
    detail = world["admin"].get(f"/api/v1/inspection-tasks/{task_id}")
    assert detail.status_code == 200, detail.text
    response = world["field"].get(f"/api/v1/field/inspection-tasks/{task_id}")
    assert response.status_code == 200, response.text
    return response.json()["actual_inspector"]


@pytest.mark.parametrize("role", ["contractor", "supervisor"])
def test_regular_completion_prints_the_completer(
    db_session, make_client, monkeypatch, tmp_path, stub_pdf, role
):
    """承攬與監造專案：非代登印完成者姓名（與現場畫面同一個結果）。"""
    world = _world(db_session, make_client, monkeypatch, tmp_path, role=role)
    task_id = _complete_task(world, db_session, "本人任務")
    task = db_session.get(InspectionTask, UUID(task_id))
    assert task.inspection_level == (
        "self_inspection" if role == "contractor" else "spot_check"
    )
    # 這正是 #1264 的情境：一般完成時 actual_inspector 沒有值。
    assert task.actual_inspector is None and task.proxy_entry is False
    _, base = _generate(world, db_session)
    assert _inspector_text(world, base, "本人任務") == _NAMES["field_user"]
    assert _field_inspector(world, task_id) == _NAMES["field_user"]
    # RPT-R30：保留實際層級供內建版面切換簽名欄，不再提示沿用一級。
    coverage = world["admin"].get(base).json()["coverage"]
    assert {item["inspection_level"] for item in coverage} == {
        "self_inspection" if role == "contractor" else "spot_check"
    }


@pytest.mark.parametrize("role", ["contractor", "supervisor"])
def test_proxy_member_prints_inspector_and_recorder(
    db_session, make_client, monkeypatch, tmp_path, stub_pdf, role
):
    """代登專案成員：印實際檢查人並標明登錄者。"""
    world = _world(db_session, make_client, monkeypatch, tmp_path, role=role)
    task_id = _complete_task(
        world,
        db_session,
        "代登內部",
        body={
            "proxy_entry": True,
            "actual_inspector_identity_type": "PROJECT_MEMBER",
            "actual_inspector_project_member_id": _member_id(
                db_session, world["project"], world["field_user_two"]
            ),
        },
    )
    _, base = _generate(world, db_session)
    assert _inspector_text(world, base, "代登內部") == (
        f"{_NAMES['field_user_two']}\n（代登：{_NAMES['field_user']}）"
    )
    assert _field_inspector(world, task_id) == _NAMES["field_user_two"]


@pytest.mark.parametrize("role", ["contractor", "supervisor"])
def test_proxy_external_person_prints_name_and_recorder(
    db_session, make_client, monkeypatch, tmp_path, stub_pdf, role
):
    """代登外部人員（不必是系統帳號）：同樣標明登錄者。"""
    world = _world(db_session, make_client, monkeypatch, tmp_path, role=role)
    _complete_task(
        world,
        db_session,
        "代登外部",
        body={
            "proxy_entry": True,
            "actual_inspector": "外部廠商 示範工程師",
            "actual_inspector_identity_type": "EXTERNAL",
        },
    )
    _, base = _generate(world, db_session)
    assert _inspector_text(world, base, "代登外部") == (
        f"外部廠商 示範工程師\n（代登：{_NAMES['field_user']}）"
    )


def test_one_report_keeps_each_inspector_with_its_task(
    db_session, make_client, monkeypatch, tmp_path, stub_pdf
):
    """一份報告含多位檢查人員：每張表對應自己的任務。"""
    world = _world(db_session, make_client, monkeypatch, tmp_path)
    _complete_task(world, db_session, "甲本人")
    _complete_task(world, db_session, "乙本人", client_key="field_two")
    _complete_task(
        world,
        db_session,
        "甲代登乙",
        body={
            "proxy_entry": True,
            "actual_inspector_identity_type": "PROJECT_MEMBER",
            "actual_inspector_project_member_id": _member_id(
                db_session, world["project"], world["field_user_two"]
            ),
        },
    )
    _complete_task(
        world,
        db_session,
        "乙代登外部",
        client_key="field_two",
        body={
            "proxy_entry": True,
            "actual_inspector": "外部單位 示範人員",
            "actual_inspector_identity_type": "EXTERNAL",
        },
    )
    _, base = _generate(world, db_session)
    docx = world["admin"].get(base + "/preview.docx").content
    printed = {
        name: values["檢查人員"]
        for name, values in _info_by_task(docx).items()
    }
    a, b = _NAMES["field_user"], _NAMES["field_user_two"]
    assert printed == {
        "甲本人": a,
        "乙本人": b,
        "甲代登乙": f"{b}\n（代登：{a}）",
        "乙代登外部": f"外部單位 示範人員\n（代登：{b}）",
    }


def test_later_account_changes_do_not_change_the_printed_name(
    db_session, make_client, monkeypatch, tmp_path, stub_pdf
):
    """改名、停用、刪除帳號後重新產生，仍是完成當時的姓名。"""
    world = _world(db_session, make_client, monkeypatch, tmp_path)
    admin = world["admin"]
    _complete_task(world, db_session, "本人任務")
    _complete_task(
        world,
        db_session,
        "代登任務",
        client_key="field_two",
        body={
            "proxy_entry": True,
            "actual_inspector_identity_type": "PROJECT_MEMBER",
            "actual_inspector_project_member_id": _member_id(
                db_session, world["project"], world["field_reader_user"]
            ),
        },
    )
    report_id, base = _generate(world, db_session)
    a, b, c = (_NAMES[key] for key in _NAMES)
    expected = {"本人任務": a, "代登任務": f"{c}\n（代登：{b}）"}

    def printed():
        docx = admin.get(base + "/preview.docx").content
        return {n: v["檢查人員"] for n, v in _info_by_task(docx).items()}

    def regenerate():
        response = admin.post(base + ":generate")
        assert response.status_code == 200, response.text
        return printed()

    assert printed() == expected
    renamed = admin.patch(
        f"/api/v1/users/{world['field_user'].id}",
        json={"name_zh": "改名後的人"},
    )
    assert renamed.status_code == 200, renamed.text
    assert regenerate() == expected
    # 改名不是來源異動：不應被標成過期。
    db_session.expire_all()
    assert db_session.get(Report, UUID(report_id)).preview_stale is False

    users = [world[key] for key in _NAMES]
    for user in users:
        disabled = admin.put(
            f"/api/v1/users/{user.id}/active", json={"is_active": False}
        )
        assert disabled.status_code == 200, disabled.text
    assert regenerate() == expected

    for user in users:
        deleted = admin.request(
            "DELETE",
            f"/api/v1/users/{user.id}",
            json={"confirmation_name": user.username},
        )
        assert deleted.status_code == 200, deleted.text
    assert regenerate() == expected


def test_task_without_snapshot_is_marked_not_guessed(
    db_session, make_client, monkeypatch, tmp_path, stub_pdf
):
    """舊任務沒有完成當時的快照：標示「舊資料，未記錄」，不印帳號。

    這裡以清除快照模擬 CMV-R22 之前完成的舊資料形狀；其餘一律走真實流程。
    """
    world = _world(db_session, make_client, monkeypatch, tmp_path)
    task_id = _complete_task(world, db_session, "舊資料任務")
    task = db_session.get(InspectionTask, UUID(task_id))
    task.completed_by_snapshot = None
    db_session.commit()
    _, base = _generate(world, db_session)
    assert _inspector_text(world, base, "舊資料任務") == _UNRECORDED
    # 現場畫面維持既有行為（沿用目前帳號姓名）。
    assert _field_inspector(world, task_id) == _NAMES["field_user"]


def _delete_account(admin, user):
    disabled = admin.put(
        f"/api/v1/users/{user.id}/active", json={"is_active": False}
    )
    assert disabled.status_code == 200, disabled.text
    deleted = admin.request(
        "DELETE",
        f"/api/v1/users/{user.id}",
        json={"confirmation_name": user.username},
    )
    assert deleted.status_code == 200, deleted.text


def test_last_known_name_after_deletion_is_not_printed_as_snapshot(
    db_session, make_client, monkeypatch, tmp_path, stub_pdf
):
    """DOM-R93：刪除帳號替舊任務補寫的姓名不是完成當時的快照。

    報告的檢查人員與登錄者一律印「（舊資料，未記錄）」；現場詳情維持
    既有行為。補寫姓名時不重新讀取已清除的主檔。
    """
    world = _world(db_session, make_client, monkeypatch, tmp_path)
    admin, user = world["admin"], world["field_user"]
    task_id = _complete_task(world, db_session, "舊資料任務")
    task = db_session.get(InspectionTask, UUID(task_id))
    task.completed_by_snapshot = None
    db_session.commit()
    _, base = _generate(world, db_session)
    assert _inspector_text(world, base, "舊資料任務") == _UNRECORDED
    # 完成後才改名，再停用、刪除帳號；刪除流程會替沒有快照的任務補寫
    # 「最後可得姓名」，內容是改名後的名字。
    renamed = admin.patch(
        f"/api/v1/users/{user.id}", json={"name_zh": "完成後才改的名"}
    )
    assert renamed.status_code == 200, renamed.text
    _delete_account(admin, user)
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(task_id))
    assert task.completed_by_snapshot["name_source"] == (
        "pre_deletion_last_known_name"
    )
    response = admin.post(base + ":generate")
    assert response.status_code == 200, response.text
    assert _inspector_text(world, base, "舊資料任務") == _UNRECORDED
    printed = _info_by_task(admin.get(base + "/preview.docx").content)
    assert "完成後才改的名" not in str(printed)


def test_last_known_name_proxy_task_marks_recorder_unrecorded(
    db_session, make_client, monkeypatch, tmp_path, stub_pdf
):
    """代登任務的登錄者只有補寫姓名：實際檢查人照印，登錄者標未記錄。"""
    world = _world(db_session, make_client, monkeypatch, tmp_path)
    admin, user = world["admin"], world["field_user"]
    task_id = _complete_task(
        world,
        db_session,
        "舊代登任務",
        body={
            "proxy_entry": True,
            "actual_inspector_identity_type": "PROJECT_MEMBER",
            "actual_inspector_project_member_id": _member_id(
                db_session, world["project"], world["field_reader_user"]
            ),
        },
    )
    task = db_session.get(InspectionTask, UUID(task_id))
    task.completed_by_snapshot = None
    db_session.commit()
    _delete_account(admin, user)
    _, base = _generate(world, db_session)
    printed = _inspector_text(world, base, "舊代登任務")
    assert printed == (
        f"{_NAMES['field_reader_user']}\n（代登：登錄者未記錄）"
    )
    assert _NAMES["field_user"] not in printed


def test_issued_report_files_and_status_do_not_change(
    db_session, make_client, monkeypatch, tmp_path, stub_pdf
):
    """已核發的檔案與狀態不受帳號變更影響。"""
    world = _world(db_session, make_client, monkeypatch, tmp_path)
    admin = world["admin"]
    _complete_task(world, db_session, "本人任務")
    report_id, base = _generate(world, db_session)
    detail = admin.get(base).json()
    issued = admin.post(
        base + ":issue",
        json={"expected_snapshot_id": detail["snapshot_id"]},
    )
    assert issued.status_code == 200, issued.text
    before = sha256(admin.get(base + "/issued.docx").content).hexdigest()
    assert (
        admin.patch(
            f"/api/v1/users/{world['field_user'].id}",
            json={"name_zh": "改名後的人"},
        ).status_code
        == 200
    )
    db_session.expire_all()
    report = db_session.get(Report, UUID(report_id))
    assert report.status == "ISSUED" and report.preview_stale is False
    after = sha256(admin.get(base + "/issued.docx").content).hexdigest()
    assert after == before == report.issued_docx_sha256
    printed = _info_by_task(admin.get(base + "/issued.docx").content)
    assert printed["本人任務"]["檢查人員"] == _NAMES["field_user"]


@pytest.mark.skipif(
    shutil.which("libreoffice") is None
    or shutil.which("pdftotext") is None
    or shutil.which("pdfinfo") is None
    or not _noto_font_installed(),
    reason=(
        "需要 LibreOffice、pdftotext 與 Noto Sans CJK TC（RPT-R17 缺字型即"
        "拒絕轉檔）；CI 的轉檔驗證另在 Docker 內執行"
    ),
)
def test_real_conversion_pdf_and_docx_contain_the_names(
    db_session, make_client, monkeypatch, tmp_path
):
    """真轉檔：PDF 與 DOCX 都有檢查人員，長姓名會換行而不破版。"""
    world = _world(db_session, make_client, monkeypatch, tmp_path)
    long_name = "外部單位" + "示範工程顧問" * 15
    assert len(long_name) <= 100
    _complete_task(world, db_session, "本人任務")
    _complete_task(
        world,
        db_session,
        "代登外部",
        client_key="field_two",
        body={
            "proxy_entry": True,
            "actual_inspector": long_name,
            "actual_inspector_identity_type": "EXTERNAL",
        },
    )
    _, base = _generate(world, db_session)
    docx = world["admin"].get(base + "/preview.docx").content
    pdf = world["admin"].get(base + "/preview.pdf").content
    assert pdf.startswith(b"%PDF")
    pdf_path = Path(tmp_path) / "preview.pdf"
    pdf_path.write_bytes(pdf)
    text = subprocess.run(
        ["pdftotext", str(pdf_path), "-"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    flat = "".join(text.split())
    a, b = _NAMES["field_user"], _NAMES["field_user_two"]
    assert a in flat
    assert f"（代登：{b}）" in flat
    # 儲存格內換行後 PDF 文字會與鄰欄交錯，改逐字計數確認沒有被截掉。
    assert all(
        flat.count(char) >= long_name.count(char) for char in set(long_name)
    )
    # 檔案屬性：標題不再是寫死的「DEMO 自主檢查表」。
    # 這份沒有另外填報告名稱，標題用「文件編號 工程名稱」。
    detail = world["admin"].get(base).json()
    report_name = f"{detail['document_number']} 示範專案"
    properties = Document(BytesIO(docx)).core_properties
    assert properties.title == report_name
    assert "DEMO" not in properties.title and properties.author == ""
    info = subprocess.run(
        ["pdfinfo", str(pdf_path)], check=True, capture_output=True, text=True
    ).stdout
    title_line = next(
        line for line in info.splitlines() if line.startswith("Title:")
    )
    assert title_line.split(":", 1)[1].strip() == report_name
    printed = _info_by_task(docx)
    assert printed["本人任務"]["檢查人員"] == a
    assert printed["代登外部"]["檢查人員"] == f"{long_name}\n（代登：{b}）"
    # 每項任務各一頁起算，沒有因長姓名多出整頁空白。
    pages = text.count("\f")
    assert 2 <= pages <= 8
