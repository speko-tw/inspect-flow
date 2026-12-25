"""RPT-AC32／AC35／AC36：版本資訊、份數可見範圍、名稱檢查與改名衝突。"""

from io import BytesIO
from uuid import UUID

import pytest
from docx import Document
from sqlalchemy import select

from app import report_template_syntax
from app.models import ReportTemplate
from app.services import report_templates
from tests.services.test_report_template_contents import _with_part


def _docx(*lines: str) -> bytes:
    document = Document()
    for line in ("{{工程名稱}} {{文件編號}}", *lines):
        document.add_paragraph(line)
    output = BytesIO()
    document.save(output)
    return output.getvalue()


@pytest.fixture
def world(perm_world, monkeypatch, tmp_path):
    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )
    return perm_world


def _upload(client, name="示範查驗表", content=None, **data):
    return client.post(
        "/api/v1/reports/templates",
        data={"name": name, **data},
        files={"file": ("demo.docx", content or _docx(), "application/docx")},
    )


def test_version_details_and_usage_visibility(world):
    """上傳者、日期、改了什麼人人可看；份數只給範本管理權者。"""
    manager = world.client("template_mgr")
    created = _upload(manager)
    assert created.status_code == 201, created.text
    template_id = created.json()["template_id"]
    second = _upload(
        manager, template_id=template_id, change_note="  簽名欄改成三格\n"
    )
    assert second.status_code == 201, second.text

    def item(name: str) -> dict:
        listed = world.client(name).get("/api/v1/reports/templates")
        assert listed.status_code == 200, listed.text
        return next(
            row for row in listed.json()["items"] if row["id"] == template_id
        )

    managed = item("template_mgr")
    assert [v["change_note"] for v in managed["versions"]] == [
        "",
        "簽名欄改成三格",
    ]
    uploader = world.user("template_mgr")
    assert {v["created_by_name"] for v in managed["versions"]} == {
        uploader.name_zh
    }
    assert managed["updated_at"] >= managed["versions"][1]["created_at"]
    assert [
        (v["pending_report_count"], v["issued_report_count"])
        for v in managed["versions"]
    ] == [(0, 0), (0, 0)]

    for reader in ("viewer", "engineer"):
        shown = item(reader)
        assert shown["versions"][1]["change_note"] == "簽名欄改成三格"
        assert shown["issued_report_count"] is None
        assert shown["pending_report_count"] is None
        versions = world.client(reader).get(
            f"/api/v1/reports/templates/{template_id}/versions"
        )
        for row in (*shown["versions"], *versions.json()["items"]):
            assert row["pending_report_count"] is None
            assert row["issued_report_count"] is None


@pytest.mark.parametrize(
    "name",
    ["示範\x00查驗表", "示範\n查驗表", "​​", "⁠ ​", "示範 表"],
)
def test_unreadable_template_names_are_rejected(world, name):
    """NUL 在 PostgreSQL 會變成 500；看不見的名稱無法在選單辨認。"""
    client = world.client("template_mgr")
    refused = _upload(client, name=name)
    assert refused.status_code == 422, refused.text
    details = refused.json()["error"]["details"]
    assert details["code"] == "INVALID_TEMPLATE_NAME"
    assert "看得見" in details["hint"]

    created = _upload(client).json()
    renamed = client.patch(
        f"/api/v1/reports/templates/{created['template_id']}",
        json={"name": name, "description": "", "expected_revision": 1},
    )
    assert renamed.status_code == 422, renamed.text


def test_control_text_is_rejected_in_description_and_change_note(world):
    client = world.client("template_mgr")
    assert _upload(client, description="說明\x00").status_code == 422
    template_id = _upload(client, description="第一行\n第二行").json()[
        "template_id"
    ]
    refused = _upload(
        client, template_id=template_id, change_note="改了\x07什麼"
    )
    assert refused.status_code == 422
    assert refused.json()["error"]["details"]["code"] == "INVALID_CHANGE_NOTE"


def test_later_rename_does_not_overwrite_an_earlier_one(world):
    client = world.client("template_mgr")
    template_id = _upload(client).json()["template_id"]
    url = f"/api/v1/reports/templates/{template_id}"
    first = client.patch(
        url,
        json={
            "name": "先存的名稱",
            "description": "先存的說明",
            "expected_revision": 1,
        },
    )
    assert first.status_code == 200, first.text
    assert first.json()["metadata_revision"] == 2
    second = client.patch(
        url,
        json={
            "name": "後存的名稱",
            "description": "",
            "expected_revision": 1,
        },
    )
    assert second.status_code == 409, second.text
    assert (
        second.json()["error"]["details"]["code"]
        == "TEMPLATE_METADATA_CHANGED"
    )
    world.db.expire_all()
    row = world.db.scalar(
        select(ReportTemplate).where(ReportTemplate.id == UUID(template_id))
    )
    assert (row.name, row.description) == ("先存的名稱", "先存的說明")


def test_check_returns_every_problem_at_once(world):
    client = world.client("template_mgr")
    document = Document()
    document.add_paragraph("{{工程名稱}} {{案名}} {{報告日}}")
    output = BytesIO()
    document.save(output)
    checked = client.post(
        "/api/v1/reports/templates:check",
        files={"file": ("demo.docx", output.getvalue(), "application/docx")},
    )
    assert checked.status_code == 422
    details = checked.json()["error"]["details"]
    assert [
        (issue["code"], issue["marker"], issue["suggestion"])
        for issue in details["issues"]
    ] == [
        ("UNKNOWN_FIELD", "{{案名}}", "{{工程名稱}}"),
        ("UNKNOWN_FIELD", "{{報告日}}", "{{報告日期}}"),
        ("MISSING_REQUIRED_FIELD", "{{文件編號}}", "{{文件編號}}"),
    ]
    assert details["code"] == "UNKNOWN_FIELD"
    # 只缺文件編號時，說明只提缺的那一個，不連已放好的工程名稱一起叫人加。
    missing = details["issues"][2]
    assert missing["hint"] == "請加入 {{文件編號}} 標記"
    assert "工程名稱" not in missing["hint"]
    # 上傳入口用同一套檢查，仍然不讓有問題的檔案存進去。
    refused = _upload(client, content=output.getvalue())
    assert refused.status_code == 422
    assert len(refused.json()["error"]["details"]["issues"]) == 3


def test_misplaced_photo_field_cannot_be_uploaded(world):
    """審查重現的樣板：只有一行「照片：{{照片}}」，不得通過檢查。"""
    client = world.client("template_mgr")
    content = _docx("照片：{{照片}}", "判定：{{結果}}")
    checked = client.post(
        "/api/v1/reports/templates:check",
        files={"file": ("demo.docx", content, "application/docx")},
    )
    assert checked.status_code == 422, checked.text
    issues = checked.json()["error"]["details"]["issues"]
    assert [(issue["code"], issue["marker"]) for issue in issues] == [
        ("PHOTO_FIELD_OUTSIDE_BLOCK", "{{照片}}"),
        ("POINT_FIELD_OUTSIDE_BLOCK", "{{結果}}"),
    ]
    assert "{{#照片}}" in issues[0]["hint"]
    assert _upload(client, content=content).status_code == 422


def test_earlier_template_with_misplaced_photo_is_explained(
    world, monkeypatch
):
    """檢查上線前已經存入的樣板：試印說明哪裡放錯，不是 500。"""
    client = world.client("template_mgr")
    with monkeypatch.context() as earlier:
        earlier.setattr(report_templates, "BLOCK_FIELDS", {})
        created = _upload(client, content=_docx("{{照片}}")).json()
    preview = client.get(
        f"/api/v1/reports/templates/{created['template_id']}"
        f"/versions/{created['version_id']}/preview"
    )
    assert preview.status_code == 422, preview.text
    details = preview.json()["error"]["details"]
    assert details["code"] == "PHOTO_FIELD_OUTSIDE_BLOCK"
    assert "{{#照片}}" in details["hint"]


def test_template_with_other_files_inside_is_refused_and_explained(
    world, monkeypatch
):
    """上傳直接退回；檢查上線前存入的樣板，試印說明原因而不是 500。"""
    client = world.client("template_mgr")
    content = _with_part(
        "http://schemas.openxmlformats.org/officeDocument/2006/"
        "relationships/oleObject",
        "application/vnd.openxmlformats-officedocument.oleObject",
    )
    refused = _upload(client, content=content)
    assert refused.status_code == 422, refused.text
    details = refused.json()["error"]["details"]
    assert details["code"] == "TEMPLATE_EMBEDDED_FILE"
    assert "請在 Word 刪掉它" in details["hint"]

    with monkeypatch.context() as earlier:
        earlier.setattr(
            report_template_syntax,
            "find_unsupported_content",
            lambda _archive: None,
        )
        created = _upload(client, content=content).json()
    preview = client.get(
        f"/api/v1/reports/templates/{created['template_id']}"
        f"/versions/{created['version_id']}/preview"
    )
    assert preview.status_code == 422, preview.text
    assert preview.json()["error"]["details"] == details


def test_example_template_can_be_downloaded_and_uploaded_as_is(world):
    """手冊用的示範樣板：看得到範本的人都能下載，原檔直接上傳就會通過。"""
    downloaded = world.client("engineer").get(
        "/api/v1/reports/templates/example"
    )
    assert downloaded.status_code == 200, downloaded.text
    assert "attachment" in downloaded.headers["content-disposition"]
    created = _upload(world.client("template_mgr"), content=downloaded.content)
    assert created.status_code == 201, created.text
    assert (
        world.client("people_mgr")
        .get("/api/v1/reports/templates/example")
        .status_code
        == 403
    )


def test_field_catalog_marks_fields_without_data(world):
    """沒有資料來源的欄位不列給人複製，否則放進去只會被退回。"""
    listed = (
        world.client("engineer").get("/api/v1/reports/templates/fields").json()
    )
    unavailable = {
        field["name"] for field in listed["fields"] if not field["available"]
    }
    assert unavailable == report_templates.UNAVAILABLE_FIELDS
