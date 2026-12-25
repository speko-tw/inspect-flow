"""RPT-AC34：檢查上線前存入的樣板，在每個會用到它的動作都要再檢查。

真端點、真檔案：先用合格的樣板建立並產生報告，再把已存入的檔案換成
內容不合格的版本，等同升級前就存入的樣板。
"""

from pathlib import Path

import pytest
from sqlalchemy import select

from app.models import ReportGenerationAttempt, ReportTemplateVersion
from tests.db import test_report_template_removal as _removal
from tests.services.test_report_template_fields import (
    _OTHER,
    _code,
    _document,
    _field,
)

# 重用「已啟用自訂樣板」的世界；PDF 轉檔是替身，本檔只驗樣板檢查。
templates = _removal.templates

_HINT = "樣板裡有會連到其他程式或檔案的欄位，請在 Word 刪除或改成一般文字。"


def _content() -> bytes:
    return _document(_field(_code(_OTHER)))


def _replace_stored_file(world) -> None:
    version = world.db.get(ReportTemplateVersion, world.v1)
    path = Path(world.storage.root) / str(version.docx_storage_key)
    assert path.exists()
    path.write_bytes(_content())


def test_upload_and_check_explain_the_reason(templates):
    client = templates.client
    files = {"file": ("demo.docx", _content(), "application/docx")}
    for response in (
        client.post("/api/v1/reports/templates:check", files=files),
        client.post(
            "/api/v1/reports/templates",
            data={"name": "示範樣板"},
            files=files,
        ),
    ):
        assert response.status_code == 422, response.text
        assert response.json()["error"]["details"] == {
            "code": "TEMPLATE_LINKED_FIELD",
            "hint": _HINT,
        }


def test_trial_print_of_a_stored_template_explains_the_reason(templates):
    _replace_stored_file(templates)
    response = templates.client.get(
        f"/api/v1/reports/templates/{templates.template_id}"
        f"/versions/{templates.v1}/preview"
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["details"] == {
        "code": "TEMPLATE_LINKED_FIELD",
        "hint": _HINT,
    }


@pytest.mark.parametrize("action", ["generate", "issue"])
def test_reports_are_not_made_from_a_stored_template(templates, action):
    """重新產生與核發都不輸出檔案，原本的預覽保留，並請人修正樣板。"""
    world = templates
    report_id = world.pending_report()
    before = world.report(report_id)
    snapshot_id = str(before.snapshot_id)
    preview = before.preview_docx_storage_key
    files = {path.name for path in Path(world.storage.root).iterdir()}
    _replace_stored_file(world)

    response = world.client.post(
        f"{world.reports}/{report_id}:{action}",
        json={"expected_snapshot_id": snapshot_id}
        if action == "issue"
        else None,
    )

    assert response.status_code == 503, response.text
    assert response.json()["error"]["details"] == {"code": "INVALID_TEMPLATE"}
    after = world.report(report_id)
    assert after.status == "PENDING_ISSUE"
    assert after.issued_docx_storage_key is None
    assert after.issued_pdf_storage_key is None
    assert after.preview_docx_storage_key == preview
    assert {p.name for p in Path(world.storage.root).iterdir()} == files
    attempt = world.db.scalar(
        select(ReportGenerationAttempt)
        .where(ReportGenerationAttempt.report_id == after.id)
        .order_by(ReportGenerationAttempt.started_at.desc())
    )
    assert (attempt.status, attempt.error_code) == (
        "FAILED",
        "INVALID_TEMPLATE",
    )
    shown = world.client.get(f"{world.reports}/{report_id}").json()
    assert "請找範本管理者修正樣板" in shown["last_attempt"]["advice"]
