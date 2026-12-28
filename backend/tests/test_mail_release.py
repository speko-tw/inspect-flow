"""PDP-R36：新外呼與無新增均須明確宣告，錯誤目錄不得靜默略過。"""

import json

import pytest

from tests.test_release_metadata import load_script


def test_outbound_declaration_added_and_none(tmp_path):
    previous, current = tmp_path / "previous", tmp_path / "current"
    (previous / "release").mkdir(parents=True)
    (current / "release").mkdir(parents=True)
    row = {
        "name": "mail.test",
        "purpose": "測試信",
        "transport": "smtp",
        "protection": "off 或 dry-run 不連線",
    }
    path = current / "release/outbound-calls.json"
    path.write_text(json.dumps([row]))
    module = load_script()
    assert module.compare_outbound_calls(previous, current) == {
        "declaration": "added",
        "new": [row],
    }
    (previous / "release/outbound-calls.json").write_text(path.read_text())
    assert module.compare_outbound_calls(previous, current) == {
        "declaration": "none",
        "new": [],
    }
    path.write_text(json.dumps([row, row]))
    with pytest.raises(module.ReleaseMetadataError, match="duplicate"):
        module.compare_outbound_calls(previous, current)


def test_exported_ref_includes_outbound_catalog(tmp_path):
    module = load_script()
    module.export_tree(module.resolve_commit("HEAD"), tmp_path)
    path = tmp_path / "release/outbound-calls.json"
    assert path.is_file()
    assert json.loads(path.read_text())[0]["name"] == "mail.test"


def test_all_mail_purposes_are_declared():
    """PDP-R36：worker 可寄送的每種用途都須在完整外呼目錄登記。"""
    from app.mail.flows import FLOW_PURPOSES
    from app.mail.overdue import OVERDUE_PURPOSE
    from app.mail.support import PURPOSE as SUPPORT_PURPOSE
    from tests.test_release_metadata import ROOT

    rows = json.loads((ROOT / "release/outbound-calls.json").read_text())
    declared = {row["name"] for row in rows}
    purposes = {"test", OVERDUE_PURPOSE, SUPPORT_PURPOSE, *FLOW_PURPOSES}
    assert "invitation" in purposes
    assert {f"mail.{purpose}" for purpose in purposes} <= declared


def test_mail_release_tables_have_explicit_row_counts():
    """PDP-R16：固定已發布郵件版，後續 migration 不改歷史驗收基準。"""
    from tests.test_release_metadata import ROOT

    module = load_script()
    current = module.resolve_commit("v0.7.6")
    result = module.build_metadata(
        previous_tag="v0.7.5",
        current_ref=current,
        image_name=module.DEFAULT_IMAGE_NAME,
        image_tag=None,
        image_digest=None,
    )
    module.validate(
        result, module.load_json(ROOT / "release/release.schema.json")
    )
    assert result["version"] == "0.7.6"
    # 已發布 v0.7.6 的固定 head，不跟隨開發分支的新 migration。
    assert result["alembic"]["head"] == "b1212a1e0003"
    assert {
        row["name"]: row["expected_rows"] for row in result["tables"]["new"]
    } == {
        "mail_deliveries": 0,
        "mail_tokens": 0,
        "mail_rate_slots": 0,
        "mail_notification_settings": 1,
        "user_mail_preferences": 0,
        "mail_generation_fences": 0,
        "user_invitations": 0,
    }
    assert "mail.invitation" in {
        row["name"] for row in result["outbound_calls"]["new"]
    }


def test_next_release_new_tables_have_declared_row_counts(monkeypatch):
    """RPT-R12：0.7.7 新表筆數依發版覆寫核對，歷史 mail 表不重算。"""
    from tests.test_release_metadata import ROOT

    module = load_script()
    current = module.resolve_commit("HEAD")
    export_tree = module.export_tree

    def export_next_release(commit, destination):
        export_tree(commit, destination)
        if commit == current:
            # 只在目前 ref 的暫存匯出樹模擬下一版，不改 repo 檔案。
            (destination / "VERSION").write_text("0.7.7\n")

    monkeypatch.setattr(module, "export_tree", export_next_release)
    result = module.build_metadata(
        previous_tag="v0.7.6",
        current_ref=current,
        image_name=module.DEFAULT_IMAGE_NAME,
        image_tag=None,
        image_digest=None,
    )
    module.validate(
        result, module.load_json(ROOT / "release/release.schema.json")
    )
    assert result["version"] == "0.7.7"
    # 模擬的是「目前 ref 當作下一版」，所以 head 必須就是 repo 目前的 head
    # （0.7.7 之後每多一支 migration，不必再回來改這裡的常數）。
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    config = Config(str(ROOT / "backend/alembic.ini"))
    config.set_main_option("script_location", str(ROOT / "backend/alembic"))
    assert [result["alembic"]["head"]] == ScriptDirectory.from_config(
        config
    ).get_heads()
    assert {
        row["name"]: row["expected_rows"] for row in result["tables"]["new"]
    } == {
        "report_template_leases": 0,
        # M3 的只追加登記事件表，升級後沒有既有事件。
        "report_events": 0,
        # 同版的 #922 專案公司新表。
        "project_company_sets": 0,
        "project_companies": 0,
        # M2 的新任務域表在升級後皆為空。
        "inspection_batches": 0,
        "result_drafts": 0,
        "result_deficiencies": 0,
        "deficiency_follow_ups": 0,
        "idempotency_requests": 0,
        # #964 的回報專用暫存與收據表在 v0.7.7 metadata 中是空表。
        "support_gate": 0,
        "support_receipts": 0,
        "support_contents": 0,
    }
    assert {row["name"] for row in result["outbound_calls"]["new"]} == {
        "mail.support_report"
    }


def test_v0_8_release_declares_support_gate_after_startup(monkeypatch):
    """SUP-R49：0.8.0 metadata 以應用啟動後的 gate 列數核對。"""
    from tests.test_release_metadata import ROOT

    module = load_script()
    current = module.resolve_commit("HEAD")
    export_tree = module.export_tree

    def export_v080(commit, destination):
        export_tree(commit, destination)
        if commit == current:
            (destination / "VERSION").write_text("0.8.0\n")
            overrides = ROOT / "release/overrides.json"
            target = destination / "release/overrides.json"
            target.write_text(overrides.read_text(encoding="utf-8"))

    monkeypatch.setattr(module, "export_tree", export_v080)
    result = module.build_metadata(
        previous_tag="v0.7.7",
        current_ref=current,
        image_name=module.DEFAULT_IMAGE_NAME,
        image_tag=None,
        image_digest=None,
    )
    module.validate(
        result, module.load_json(ROOT / "release/release.schema.json")
    )
    assert result["version"] == "0.8.0"
    new_rows = {
        row["name"]: row["expected_rows"] for row in result["tables"]["new"]
    }
    assert new_rows["support_gate"] == 1


def test_mail_catalog_declarations_are_valid(tmp_path):
    """PDP-R36：完整目錄沿用發版產生器的欄位與重名驗證。"""
    from tests.test_release_metadata import ROOT

    result = load_script().compare_outbound_calls(tmp_path, ROOT)
    assert result["declaration"] == "added"
    assert all(row["transport"] == "smtp" for row in result["new"])
