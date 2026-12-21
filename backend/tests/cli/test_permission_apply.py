"""#1083：正式轉換指令（SQLite）。PostgreSQL 見 tests/db。"""

import json

import pytest
from sqlalchemy import Engine

from app.cli.__main__ import main
from tests.cli.permission_apply_support import (
    exercise_apply,
    exercise_post_commit_failure,
    exercise_stale_digest,
    fill,
    run,
    template,
)
from tests.cli.permission_preview_support import fingerprint, seed_legacy


def test_apply_full_flow(engine: Engine, capsys, tmp_path):
    exercise_apply(engine, capsys, tmp_path)


def test_stale_digest_refuses_without_writing(engine, capsys, tmp_path):
    exercise_stale_digest(engine, capsys, tmp_path)


def test_decision_file_problems_are_listed(engine, capsys, tmp_path):
    """格式錯誤一次列完；決定檔指向不存在的人或專案也拒絕。"""
    seed_legacy(engine, include_variants=True)
    raw = fill(template(capsys), tmp_path / "d.json")
    user_id = next(iter(raw["users"]))
    raw["users"][user_id]["management_rights"] = ["root"]
    raw["users"]["00000000-0000-0000-0000-000000000000"] = {
        "management_rights": []
    }
    raw["surprise"] = 1
    bad = tmp_path / "bad.json"
    bad.write_text(json.dumps(raw))
    code, _, err = run(capsys, "--decisions", str(bad))
    assert code == 2
    assert "management_rights 只能是" in err and "未知欄位" in err
    missing = tmp_path / "missing.json"
    assert run(capsys, "--decisions", str(missing))[0] == 2
    not_json = tmp_path / "x.json"
    not_json.write_text("{")
    assert run(capsys, "--decisions", str(not_json))[0] == 2


def test_unknown_user_and_deleted_rights_are_rejected(
    engine, capsys, tmp_path
):
    seed_legacy(engine, include_variants=True)
    raw = fill(template(capsys), tmp_path / "d.json")
    raw["users"]["00000000-0000-0000-0000-000000000000"] = {
        "management_rights": []
    }
    deleted = next(
        k
        for k, v in raw["users"].items()
        if v["username"] == "preview-deleted"
    )
    raw["users"][deleted]["management_rights"] = ["people"]
    path = tmp_path / "bad.json"
    path.write_text(json.dumps(raw))
    code, out, _ = run(capsys, "--decisions", str(path))
    assert code == 1
    assert "不在資料庫中" in out and "已刪除帳號不得授予管理權" in out
    before = fingerprint(engine)
    code, _, err = run(
        capsys,
        "--decisions",
        str(path),
        "--apply",
        "--confirm-backup",
        "--expect-digest",
        "0" * 64,
    )
    assert code == 1 and "不在資料庫中" in err
    assert fingerprint(engine) == before


def test_missing_database_is_not_created(tmp_path, monkeypatch, capsys):
    missing = tmp_path / "missing.db"
    monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", f"sqlite:///{missing}")
    decisions = tmp_path / "d.json"
    decisions.write_text(
        json.dumps(
            {
                "kind": "permission-conversion-decisions",
                "database_revisions": [],
                "users": {},
            }
        )
    )
    assert main(["permission-apply", "--decisions", str(decisions)]) == 2
    assert not missing.exists()
    assert "無法讀寫資料庫" in capsys.readouterr().err


@pytest.mark.parametrize("flag", ["markdown", "json"])
def test_template_and_plan_never_leak_contact_data(
    engine, capsys, tmp_path, flag
):
    from tests.permission_conversion_fixtures import (
        SEED_EMAIL,
        SEED_PASSWORD_HASH,
    )

    seed_legacy(engine, include_variants=True)
    fill(template(capsys), tmp_path / "d.json")
    _, out, _ = run(
        capsys, "--decisions", str(tmp_path / "d.json"), "--format", flag
    )
    assert SEED_EMAIL not in out and SEED_PASSWORD_HASH not in out
    assert "@example.test" not in out


@pytest.mark.parametrize("mode", ["mismatch", "error"])
def test_post_commit_failure_uses_exit_code_3(engine, capsys, tmp_path, mode):
    exercise_post_commit_failure(engine, capsys, tmp_path, mode)


def test_apply_never_creates_a_missing_database(tmp_path, monkeypatch, capsys):
    """--apply 與 dry-run 一樣不得為拼錯的路徑建立空資料庫。"""
    missing = tmp_path / "missing.db"
    monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", f"sqlite:///{missing}")
    decisions = tmp_path / "d.json"
    decisions.write_text(
        json.dumps(
            {
                "kind": "permission-conversion-decisions",
                "database_revisions": [],
                "confirmed_by": "DEMO 負責人",
                "users": {},
            }
        )
    )
    code = main(
        [
            "permission-apply",
            "--decisions",
            str(decisions),
            "--apply",
            "--confirm-backup",
            "--expect-digest",
            "0" * 64,
        ]
    )
    assert code == 2
    assert not missing.exists()
    assert "無法讀寫資料庫" in capsys.readouterr().err
