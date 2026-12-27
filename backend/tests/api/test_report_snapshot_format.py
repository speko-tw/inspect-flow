"""RPT-R12、RPT-R14（#1270）：舊格式預覽一律過期，不得核發，也不說成資料被改。"""

from uuid import UUID

import pytest
from sqlalchemy import select

from app.models import Report, ReportGenerationAttempt, ReportSnapshot
from app.services import report_issuance as issuance
from app.services import report_snapshot_format as snapshot_format
from app.services.report_snapshot_format import (
    SNAPSHOT_FORMAT_KEY,
    SNAPSHOT_FORMAT_VERSION,
    SYSTEM_UPDATED_MESSAGE,
)
from app.storage import LocalStorage, get_storage_settings
from tests.api.test_report_issuance import (
    _issue,
    _reviewed,
    pending,  # noqa: F401 - 共用真實樣板、Storage 與產製流程的 fixture
)
from tests.api.test_report_source_drift import (
    _generate,
    env,  # noqa: F401 - 全部項次、照片與註記都收錄的報告
)
from tests.api.test_report_source_drift import named_issuer as named_issuer
from tests.report_snapshots import make_snapshot_outdated

# 匯入的 fixture 與測試參數同名，參數行才需要關閉 F811。

# 沒有版本（v0.7.6 以前）、較舊與較新（還原到舊版程式）的快照。
_OTHER_VERSIONS = [None, 0, 1, SNAPSHOT_FORMAT_VERSION + 1]


def _listed(client, base) -> dict:
    items = client.get(base.rsplit("/", 1)[0]).json()["items"]
    return next(row for row in items if row["id"] == base.rsplit("/", 1)[1])


def _report(db_session, report_id: UUID) -> Report:
    db_session.expire_all()
    report = db_session.get(Report, report_id)
    assert report is not None
    return report


def _attempts(db_session, report_id: UUID) -> list[ReportGenerationAttempt]:
    return list(
        db_session.scalars(
            select(ReportGenerationAttempt)
            .where(ReportGenerationAttempt.report_id == report_id)
            .order_by(ReportGenerationAttempt.started_at)
        )
    )


def _data_change_claims(payload: dict) -> list[str]:
    """畫面會顯示的說明裡，把過期說成資料或表單被改的句子。"""
    lines = [payload["change_summary"] or "", *payload.get("changes", [])]
    return [line for line in lines if "修改" in line or "變動" in line]


@pytest.mark.parametrize("version", _OTHER_VERSIONS)
def test_outdated_preview_cannot_be_issued_directly(
    pending,  # noqa: F811
    db_session,
    version,
):
    """不先開清單或詳情也擋得下；沒有核發結果，也不留失敗紀錄。"""
    _, _, client, base, report_id = pending
    reviewed = _reviewed(client, base)
    files = set(LocalStorage(get_storage_settings().root).root.iterdir())
    make_snapshot_outdated(
        db_session, _report(db_session, report_id), version=version
    )

    response = client.post(base + ":issue", json=reviewed)

    assert response.status_code == 409, response.text
    assert response.json()["error"]["code"] == "report.preview_outdated"
    report = _report(db_session, report_id)
    assert report.status == "PENDING_ISSUE"
    assert report.preview_stale is True
    assert report.issued_at is None
    assert [row.status for row in _attempts(db_session, report_id)] == [
        "SUCCEEDED"
    ]
    assert (
        set(LocalStorage(get_storage_settings().root).root.iterdir()) == files
    )


@pytest.mark.parametrize("version", _OTHER_VERSIONS)
def test_outdated_preview_says_the_system_was_updated(
    env,  # noqa: F811
    version,
    named_issuer,
):
    """清單與詳情同一個原因；沒有人改過資料時不得暗示有。"""
    client, base = env["client"], env["base"]
    assert _generate(env).status_code == 200
    make_snapshot_outdated(env["db"], env["report"], version=version)

    listed, detail = _listed(client, base), client.get(base).json()

    for payload in (listed, detail):
        assert payload["status"] == "EXPIRED"
        assert payload["system_updated"] is True
        assert payload["change_summary"] == SYSTEM_UPDATED_MESSAGE
        assert _data_change_claims(payload) == []
    assert detail["changes"] == []
    # 已經標過期之後再核發，原因仍是系統更新，不是資料變動。
    refused = _issue(named_issuer, base)
    assert refused.status_code == 409, refused.text
    assert refused.json()["error"]["code"] == "report.preview_outdated"
    assert client.get(base + "/preview.pdf").status_code == 200


def test_outdated_preview_still_lists_real_changes(
    pending,  # noqa: F811
    db_session,
):
    """舊格式之後真的有人改資料與表單，仍列出改了什麼。"""
    world, _, client, base, report_id = pending
    make_snapshot_outdated(db_session, _report(db_session, report_id))
    world["result"].comment = "更正後的備註"
    db_session.commit()
    revision = client.get(base).json()["form_revision"]
    saved = client.patch(
        base + "/form",
        json={"name": "改過的名稱", "expected_form_revision": revision},
    )
    assert saved.status_code == 200, saved.text

    detail = client.get(base).json()

    assert detail["system_updated"] is True
    assert (
        detail["change_summary"] == f"表單內容已修改；{SYSTEM_UPDATED_MESSAGE}"
    )
    assert "報告名稱已修改。" in detail["changes"]
    assert any("查核結果" in line for line in detail["changes"])
    assert "查核資料有修改。" not in detail["changes"]


def test_regenerating_an_outdated_preview_makes_it_issuable(
    pending,  # noqa: F811
    db_session,
):
    """重產後快照帶目前版本，版次與日期由新快照印出。"""
    _, _, client, base, report_id = pending
    make_snapshot_outdated(db_session, _report(db_session, report_id))
    assert client.get(base).json()["status"] == "EXPIRED"

    assert client.post(base + ":generate").status_code == 200

    detail = client.get(base).json()
    assert detail["status"] == "PENDING_ISSUE"
    assert detail["system_updated"] is False
    assert detail["change_summary"] is None
    snapshot = db_session.get(
        ReportSnapshot, _report(db_session, report_id).snapshot_id
    )
    assert snapshot is not None
    data = snapshot.data_snapshot_json
    assert data[SNAPSHOT_FORMAT_KEY] == SNAPSHOT_FORMAT_VERSION
    assert data["report"]["revision_label"] == "A"
    assert data["report"]["date"]
    assert _issue(client, base).status_code == 200


def test_format_is_checked_again_after_the_final_lock(
    pending,  # noqa: F811
    db_session,
    monkeypatch,
):
    """轉檔期間格式才變成不符，也由鎖內的最後檢查擋下並清掉新檔。"""
    _, _, client, base, report_id = pending
    original = issuance.convert_docx_to_pdf
    storage = LocalStorage(get_storage_settings().root)
    before = set(storage.root.iterdir())

    def converting(docx, **kwargs):
        monkeypatch.setattr(
            snapshot_format,
            "SNAPSHOT_FORMAT_VERSION",
            SNAPSHOT_FORMAT_VERSION + 1,
        )
        return original(docx, **kwargs)

    monkeypatch.setattr(issuance, "convert_docx_to_pdf", converting)
    response = _issue(client, base)

    assert response.status_code == 409, response.text
    assert response.json()["error"]["code"] == "report.preview_outdated"
    report = _report(db_session, report_id)
    assert report.status == "PENDING_ISSUE"
    assert report.preview_stale is True
    assert report.issued_docx_storage_key is None
    assert set(storage.root.iterdir()) == before
    attempt = _attempts(db_session, report_id)[-1]
    assert (attempt.status, attempt.error_code) == (
        "FAILED",
        "PREVIEW_OUTDATED",
    )
    detail = client.get(base).json()
    assert detail["last_attempt"]["reason"] == "系統已更新"
    assert _data_change_claims(detail) == []


def test_issued_report_is_untouched_by_a_format_change(
    pending,  # noqa: F811
    db_session,
    monkeypatch,
):
    """已核發的狀態與檔案不看格式版本；出新版沿用原本流程。"""
    _, _, client, base, report_id = pending
    assert _issue(client, base).status_code == 200
    files = {
        extension: client.get(f"{base}/issued.{extension}").content
        for extension in ("docx", "pdf")
    }
    updated_at = _report(db_session, report_id).updated_at
    monkeypatch.setattr(
        snapshot_format, "SNAPSHOT_FORMAT_VERSION", SNAPSHOT_FORMAT_VERSION + 1
    )

    for payload in (_listed(client, base), client.get(base).json()):
        assert payload["status"] == "ISSUED"
        assert payload["system_updated"] is False
        assert payload["change_summary"] is None
    for extension, content in files.items():
        assert client.get(f"{base}/issued.{extension}").content == content
    report = _report(db_session, report_id)
    assert report.preview_stale is False
    assert report.updated_at == updated_at
    revised = client.post(
        base + ":revise",
        json={"previous_sent": False, "revision_note": "新版"},
    )
    assert revised.status_code == 201, revised.text
