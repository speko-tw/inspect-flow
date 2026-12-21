"""#1200：CLI 入口、錯誤處理、穩定輸出與全表唯讀證據。"""

import json

import pytest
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


def test_review_summary_and_compact_markdown_cover_loaded_variants(engine):
    """頂層逐人計數、專案名稱、缺碼與已刪除狀態均來自真 DB 載入。"""
    report = exercise_preview(engine)
    summary = report["review_summary"]
    assert summary["pending_users"] == 6
    assert summary["total_users"] == 13
    assert len(summary["items"]) == 7
    missing = next(
        item
        for item in summary["items"]
        if item["username"] == "preview-unprovisioned"
    )
    assert missing["project_name"] == "DEMO 工程"
    assert missing["missing_module_codes"] == ["inspection.use"]
    markdown = render_markdown(report)
    assert "## 待確認 6／13 人" in markdown
    assert markdown.index("## 待確認") < markdown.index("## DEMO 權限演練")
    assert "| 人員 | 原因 | 專案名稱 |" in markdown
    assert "缺少 使用查核模組（舊制） (inspection.use)" in markdown
    assert "（專案 DEMO 工程）" in markdown
    assert "帳號：已刪除" in markdown and "帳號：停用" in markdown
    assert markdown.count("admin.all_project_content") == 1
    admin = markdown.split("## 載入測試 admin（preview-admin）", 1)[1]
    assert "DEMO 工程" in admin and "未加入的第二工程" in admin
    assert "專案持有授權" not in admin
    assert markdown.count("**全域目前可用**") == 2
    assert markdown.count("**專案目前可用**") == 2
    assert "舊制現場人員原可透過查核任務看照片" in markdown
    admin_user = next(u for u in report["users"] if u["admin"])
    admin_user["projects"][0]["project_name"] = "project.create"
    assert "涵蓋專案：project.create、未加入的第二工程" in render_markdown(
        report
    )


def test_outputs_exclude_seeded_email_and_password_hash(engine, capsys):
    """實際存在的聯絡資料與測試雜湊不能經兩種 CLI 格式洩漏。"""
    from sqlalchemy import select
    from sqlalchemy.orm import Session

    from app.models import User, UserPassword
    from tests.cli.permission_preview_support import seed_legacy
    from tests.permission_conversion_fixtures import (
        SEED_EMAIL,
        SEED_PASSWORD_HASH,
    )

    seed_legacy(engine)
    with Session(engine) as session:
        assert session.scalar(select(User.email)) == SEED_EMAIL
        assert (
            session.scalar(select(UserPassword.password_hash))
            == SEED_PASSWORD_HASH
        )
    for format_ in ("json", "markdown"):
        assert main(["permission-preview", "--format", format_]) == 0
        output = capsys.readouterr().out
        assert SEED_EMAIL not in output and SEED_PASSWORD_HASH not in output
        assert '"email"' not in output and '"password_hash"' not in output


def test_cli_main_opens_sqlite_in_readonly_uri_mode(
    engine, monkeypatch, capsys
):
    """走正式 main，確認 URL 的 mode=ro 並在 query_only 之前拒絕寫入。"""
    from sqlalchemy import select, update
    from sqlalchemy.exc import DBAPIError

    from app.cli import permission_preview
    from app.models import User
    from tests.cli.permission_preview_support import seed_legacy

    seed_legacy(engine)
    before = fingerprint(engine)
    original = permission_preview.create_engine
    seen = []

    def readonly_engine(url):
        assert url.get_backend_name() == "sqlite"
        assert url.query["mode"] == "ro" and url.query["uri"] == "true"
        result = original(url)
        with result.connect() as connection:
            assert connection.scalar(select(User.id)) is not None
            with pytest.raises(DBAPIError, match="readonly"):
                connection.execute(update(User).values(is_active=False))
        seen.append(url)
        return result

    monkeypatch.setattr(permission_preview, "create_engine", readonly_engine)
    assert main(["permission-preview", "--format", "json"]) == 0
    assert json.loads(capsys.readouterr().out)["users"]
    assert len(seen) == 1
    assert fingerprint(engine) == before


def test_empty_review_summary_is_explicit(engine):
    """沒有待確認帳號時仍顯示總數與空清單，不輸出誤導的空白段落。"""
    from app.cli.permission_preview import build_preview, readonly_session

    with readonly_session(engine) as session:
        report = build_preview(session)
    assert report["review_summary"] == {
        "pending_users": 0,
        "total_users": 0,
        "items": [],
    }
    markdown = render_markdown(report)
    assert "待確認 0／0 人" in markdown and "無待確認項目" in markdown


@pytest.mark.parametrize(
    ("url", "failure", "message"),
    [
        ("mysql://user:private-value@localhost/db", None, "不支援"),
        (
            "postgresql://user:private-value@localhost/db",
            ValueError,
            "設定無效",
        ),
        (
            "postgresql://user:private-value@localhost/db",
            ImportError,
            "缺少資料庫驅動",
        ),
    ],
)
def test_configuration_errors_explain_cause_without_traceback(
    monkeypatch,
    capsys,
    url,
    failure,
    message,
):
    """不支援設定與缺驅動分開回覆，均不把連線字串或 traceback 印出。"""
    from app.cli import permission_preview

    def broken_engine(_url):
        assert failure is not None, "不支援的 backend 不應載入驅動"
        raise failure("private-value")

    monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", url)
    monkeypatch.setattr(permission_preview, "create_engine", broken_engine)
    assert main(["permission-preview"]) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    assert message in captured.err
    assert "private-value" not in captured.err
    assert "Traceback" not in captured.err and "schema" not in captured.err


def test_missing_dialect_plugin_is_reported_as_driver_error(
    monkeypatch, capsys
):
    """不存在的 driver plugin 也不能誤報為 schema 錯誤或洩漏連線設定。"""
    monkeypatch.setenv(
        "INSPECTFLOW_DATABASE_URL",
        "postgresql+previewmissing://user:private-value@localhost/db",
    )
    assert main(["permission-preview"]) == 2
    captured = capsys.readouterr()
    assert "缺少資料庫驅動" in captured.err
    assert (
        "private-value" not in captured.err and "Traceback" not in captured.err
    )
    assert "schema" not in captured.err and captured.out == ""


def test_review_table_asks_what_the_owner_must_decide(engine):
    """#1083：「要你決定」欄寫出問題，並說清管理權兩種來源的差別。"""
    report = exercise_preview(engine)
    markdown = render_markdown(report)
    header = "| 人員 | 原因 | 專案名稱 | 要你決定 |"
    assert header in markdown
    # 同一段開頭交代：映射來的管理權自動套用；未自動授予指 project.create。
    intro = markdown.split("## 待確認", 1)[1].split(header, 1)[0]
    assert "看全部專案進度" in intro and "跨專案管理權" in intro
    assert "project.create" in intro and "要你決定" in intro
    assert "此人已因已裁定的「看全部專案進度」映射取得跨專案管理權" in markdown
    assert "要不要授予人員管理" in markdown
    assert "要給哪個固定角色" in markdown
    for item in report["review_summary"]["items"]:
        assert item["decision"]
    assert "未自動授予" in "".join(report["notes"])
