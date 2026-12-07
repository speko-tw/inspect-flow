"""DPL-R03：重啟不得替換有效設定碼或已設定的管理員密碼。"""

from datetime import timedelta

import pytest
from sqlalchemy import select

from app.auth.password_service import set_password
from app.cli import ensure_initial_setup
from app.cli.init_system import run
from app.db import clock
from app.models import SetupCode, User


@pytest.mark.parametrize("state", ["empty", "password", "valid", "expired"])
def test_initialize_only_when_needed(
    session_factory, monkeypatch, state, capsys
):
    monkeypatch.setattr(
        ensure_initial_setup, "get_session_factory", lambda: session_factory
    )
    old_id = None
    if state != "empty":
        assert run(session_factory, output=lambda _: None) == 0
        with session_factory() as db:
            admin = db.scalars(select(User)).one()
            code = db.scalars(select(SetupCode)).one()
            old_id = code.id
            if state == "password":
                set_password(
                    db, admin, "StrongPassword2026!", is_temporary=False
                )
            elif state == "expired":
                code.expires_at = clock.utc_now() - timedelta(seconds=1)
            db.commit()
    calls = []
    original = ensure_initial_setup.initialize

    def initialize(factory):
        calls.append(True)
        return original(factory, output=lambda _: None)

    monkeypatch.setattr(ensure_initial_setup, "initialize", initialize)
    capsys.readouterr()
    assert ensure_initial_setup.main() == 0
    out = capsys.readouterr().out
    # 只有「有效舊碼」分支要印救援提示；其餘分支不得輸出提示。
    assert (ensure_initial_setup.PENDING_CODE_NOTICE in out) == (
        state == "valid"
    )
    assert "First-login code:" not in out
    assert bool(calls) == (state in {"empty", "expired"})
    with session_factory() as db:
        active = db.scalars(
            select(SetupCode).where(SetupCode.voided_at.is_(None))
        ).all()
        if state == "valid":
            assert len(active) == 1
            assert active[0].id == old_id
        elif state in {"empty", "expired"}:
            assert len(active) == 1
            assert active[0].id != old_id
            assert active[0].expires_at > clock.utc_now()


def test_notice_skips_write_and_rescue_voids_old_code(
    session_factory, monkeypatch, capsys
):
    """略過時不簽發、不寫資料；救援指令作廢舊碼並簽發可用新碼。"""
    monkeypatch.setattr(
        ensure_initial_setup, "get_session_factory", lambda: session_factory
    )
    assert run(session_factory, output=lambda _: None) == 0
    with session_factory() as db:
        old = db.scalars(select(SetupCode)).one()
        old_id, old_hash = old.id, old.code_hash
    capsys.readouterr()
    assert ensure_initial_setup.main() == 0
    out = capsys.readouterr().out
    assert "python -m app.cli.init_system" in out
    assert "作廢" in out
    with session_factory() as db:
        rows = db.scalars(select(SetupCode)).all()
        assert [r.id for r in rows] == [old_id]
        assert rows[0].voided_at is None
        assert rows[0].code_hash == old_hash
    # 救援：與文件指令相同的入口。
    printed = []
    assert run(session_factory, output=printed.append) == 0
    assert printed[0].startswith("First-login code: ")
    with session_factory() as db:
        old = db.get(SetupCode, old_id)
        assert old.voided_at is not None
        active = db.scalars(
            select(SetupCode).where(SetupCode.voided_at.is_(None))
        ).all()
        assert len(active) == 1
        assert active[0].id != old_id
