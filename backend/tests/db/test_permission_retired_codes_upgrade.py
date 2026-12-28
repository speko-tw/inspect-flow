"""T7CI：v0.7.7 的全部撤回碼在升級、登入與轉換指令中仍可讀。"""

from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from alembic import command
from app.auth.passwords import hash_password
from app.db.engine import create_engine_from_settings, dispose_engine
from app.main import create_app
from app.models import Project, Role, RolePermission, User, UserPassword
from app.models.role import PermissionCodeValidationError
from app.permission_codes import is_permission_code_registered
from tests.cli import permission_apply_support
from tests.cli.permission_apply_support import exercise_apply, seed_world
from tests.db.historical_models import bind_historical_models
from tests.fixtures.upgrade.populated_v077 import FIXTURE_REVISION
from tests.permission_conversion_fixtures import RETIRED_SHEET_PERMISSION_CODES


def _legacy_rows(engine):
    with Session(engine) as session:
        return set(
            session.execute(
                select(
                    RolePermission.id,
                    RolePermission.role_id,
                    RolePermission.code,
                )
            ).all()
        )


def _login():
    client = TestClient(create_app(), base_url="https://testserver")
    try:
        response = client.post(
            "/api/v1/auth/login",
            json={
                "login": "demo-preview",
                "password": "DEMO-upgrade-password",
            },
        )
        assert response.status_code == 200, response.text
        assert client.get("/api/v1/auth/me").status_code == 200
    finally:
        client.close()


def test_v077_retired_codes_survive_upgrade_login_and_conversion(
    db_url, monkeypatch, capsys, tmp_path, request
):
    """不重登記舊碼、不刪歷史列，仍可走真登入與完整 preview/apply。"""
    config = Config(str(Path(__file__).parents[2] / "alembic.ini"))
    command.upgrade(config, FIXTURE_REVISION)
    engine = create_engine_from_settings(db_url)
    try:
        assert engine.dialect.name == request.config.getoption("--db-backend")
        if engine.dialect.name == "postgresql":
            with engine.connect() as connection:
                assert connection.scalar(
                    text("SELECT current_database()")
                ) == (make_url(db_url).database)
        # 升級前只映射當時的 Project 欄位，不能先讀入報告線新欄。
        historical = {"Project": Project}
        bind_historical_models(historical, engine)
        with patch.object(
            permission_apply_support, "Project", historical["Project"]
        ):
            seed_world(engine)
        with Session(engine) as session:
            user = session.scalar(
                select(User).where(User.username == "demo-preview")
            )
            assert user is not None
            user.account_activation = "ready"
            password = session.scalar(
                select(UserPassword).where(UserPassword.user_id == user.id)
            )
            assert password is not None
            password.password_hash = hash_password("DEMO-upgrade-password")
            session.commit()
        before = _legacy_rows(engine)
        assert RETIRED_SHEET_PERMISSION_CODES <= {row.code for row in before}
        monkeypatch.setenv("INSPECTFLOW_ALLOW_DOMAIN_RESET", "1")
        command.upgrade(config, "head")
        dispose_engine()
        assert _legacy_rows(engine) == before
        with Session(engine) as session:
            for role in session.scalars(select(Role)):
                assert role.permission_codes
                assert all(
                    isinstance(row.code, str) for row in role.permission_codes
                )
        # 歷史列能讀不代表可授予；現行寫入驗證仍拒絕六個撤回碼。
        for code in RETIRED_SHEET_PERMISSION_CODES:
            assert not is_permission_code_registered(code)
            with pytest.raises(PermissionCodeValidationError):
                RolePermission(role_id=uuid4(), code=code)
        _login()
        capsys.readouterr()
        exercise_apply(engine, capsys, tmp_path, seed=False)
        assert _legacy_rows(engine) == before
        _login()
    finally:
        engine.dispose()
        dispose_engine()
