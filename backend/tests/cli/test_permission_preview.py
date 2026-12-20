"""#1200：CLI 入口、錯誤處理、穩定輸出與全表唯讀證據。"""

import json

from sqlalchemy import Engine

from app.cli.__main__ import main
from app.cli.permission_preview import render_markdown
from tests.cli.permission_preview_support import exercise_preview, fingerprint


def test_preview_cli_is_readonly_and_repeatable(engine: Engine, capsys):
    report = exercise_preview(engine)
    before = fingerprint(engine)
    assert main(["permission-preview", "--format", "json"]) == 0
    first = capsys.readouterr().out
    assert json.loads(first) == report
    assert main(["permission-preview", "--format", "json"]) == 0
    assert capsys.readouterr().out == first
    assert main(["permission-preview"]) == 0
    markdown = capsys.readouterr().out
    assert "DEMO 權限演練" in markdown
    assert "manager" in markdown
    assert "跨專案管理權" in markdown
    assert "執行現場查核" in markdown
    assert "多了什麼" in markdown and "少了什麼" in markdown
    assert "待逐人確認" in markdown and "原可開專案" in markdown
    assert fingerprint(engine) == before


def test_missing_database_not_created(tmp_path, monkeypatch, capsys):
    missing = tmp_path / "missing.db"
    monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", f"sqlite:///{missing}")
    assert main(["permission-preview"]) == 2
    assert not missing.exists()
    assert "無法讀取資料庫" in capsys.readouterr().err


def test_bad_schema_returns_error_without_connection_secrets(
    tmp_path, monkeypatch, capsys
):
    target = tmp_path / "bad.db"
    target.touch()
    monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", f"sqlite:///{target}")
    assert main(["permission-preview"]) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    assert str(target) not in captured.err


def test_markdown_escapes_data(engine: Engine):
    report = exercise_preview(engine)
    report["users"][0]["name"] = "<script>|`姓名\n下一行"
    markdown = render_markdown(report)
    assert "<script>" not in markdown
    assert "&lt;script&gt;&#124;&#96;姓名 下一行" in markdown
