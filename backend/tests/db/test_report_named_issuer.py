"""RPT-R24：具名核發與新版的一般管理員例外。

具名規則依 07-permission-model，協調者判斷。
"""

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AuditLog, ProjectMember, Report, ReportGenerationAttempt
from app.storage import LocalStorage, get_storage_settings
from tests.api.test_report_generation import _make_client
from tests.api.test_report_issuance import _issue
from tests.api.test_report_issuance import pending as pending
from tests.db.conftest import create_root_user_with_company, make_system_admin
from tests.db.test_evidence_upload_postgresql import (
    _dispose_shared_engine,
    db_session,
    engine,
    make_client,
    migrated_url,
)

__all__ = [
    "_dispose_shared_engine",
    "db_session",
    "engine",
    "make_client",
    "migrated_url",
]


@pytest.mark.parametrize("identity", ["builtin", "named_admin", "manager"])
def test_report_issuance_requires_named_authority(
    pending, db_session, engine, make_client, identity
):
    """真實 API 驗證具名核發權限，拒絕時不寫入核發成果。"""
    world, admin, client, base, report_id = pending
    user = admin
    if identity != "named_admin":
        user = create_root_user_with_company(db_session, "DEMOISSUER")
        if identity == "builtin":
            make_system_admin(user)
        else:
            db_session.add(
                ProjectMember(
                    project_id=world["project"].id,
                    user_id=user.id,
                    role="manager",
                    created_by=admin.id,
                    updated_by=admin.id,
                )
            )
        # 建立登入會重讀帳號；身分旗標須先提交，才代表真實內建 admin。
        db_session.commit()
        client = _make_client(make_client, db_session, user)
    assert user.is_system is (identity == "builtin")
    actor_id, actor_name = user.id, user.name_zh
    storage = LocalStorage(get_storage_settings().root)
    before_keys = set(storage.iter_keys())
    with Session(engine) as probe:
        before_attempts = set(
            probe.scalars(select(ReportGenerationAttempt.id))
        )
    detail = client.get(base)
    assert detail.status_code == 200, detail.text
    assert detail.json()["can_issue"] is (identity != "builtin")
    assert detail.json()["can_revise"] is True
    assert detail.json()["issue_requires_named_account"] is (
        identity == "builtin"
    )
    response = _issue(client, base)
    if identity != "builtin":
        assert response.status_code == 200, response.text
        with Session(engine) as probe:
            report = probe.get(Report, report_id)
            assert report is not None and report.status == "ISSUED"
            assert report.issued_by == actor_id
            assert report.issued_by_name == actor_name
        return
    assert response.status_code == 403, response.text
    assert (
        response.json()["error"]["code"] == "report.builtin_admin_not_allowed"
    )
    with Session(engine) as probe:
        report = probe.get(Report, report_id)
        assert report is not None
        assert report.status == "PENDING_ISSUE"
        assert report.issued_at is None
        assert report.issued_by_name is None
        assert set(probe.scalars(select(ReportGenerationAttempt.id))) == (
            before_attempts
        )
        assert (
            probe.scalar(
                select(AuditLog.id).where(
                    AuditLog.event_type == "report.issued"
                )
            )
            is None
        )
    assert set(storage.iter_keys()) == before_keys


def test_builtin_admin_can_create_revision(pending, db_session, make_client):
    """RPT-R24 協調者判斷：出新版沿用一般權限與 Admin 例外。"""
    _world, _admin, client, base, _report_id = pending
    assert _issue(client, base).status_code == 200
    builtin = make_system_admin(
        create_root_user_with_company(db_session, "DEMOREVISION")
    )
    db_session.commit()
    builtin_client = _make_client(make_client, db_session, builtin)
    assert builtin.is_system and builtin.is_admin
    response = builtin_client.post(
        base + ":revise", json={"previous_sent": False}
    )
    assert response.status_code == 201, response.text
    next_base = base.rsplit("/", 1)[0] + "/" + response.json()["report_id"]
    assert builtin_client.post(next_base + ":generate").status_code == 200
    denied = _issue(builtin_client, next_base)
    assert denied.status_code == 403, denied.text
    assert denied.json()["error"]["code"] == "report.builtin_admin_not_allowed"
