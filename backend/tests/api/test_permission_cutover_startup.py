"""#1237：啟動時僅提醒整庫尚未切換，不阻擋服務或洩漏資料。"""

import logging

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.db.clock import utc_now
from app.main import create_app
from app.models import AuditLog, ProjectMember
from app.services.permissions import has_only_legacy_memberships


def test_cutover_inventory_does_not_flush_pending_role_changes(perm_world):
    db = perm_world.db
    db.execute(update(ProjectMember).values(role=None))
    db.commit()
    member = db.scalars(select(ProjectMember)).first()
    assert member is not None
    member.role = "viewer"
    assert has_only_legacy_memberships(db) is True
    assert member in db.dirty
    db.flush()
    assert has_only_legacy_memberships(db) is False


@pytest.mark.parametrize("state", ["legacy", "fixed", "mixed", "converted"])
def test_startup_cutover_warning(perm_world, caplog, state):
    world = perm_world
    if state != "fixed":
        world.db.execute(update(ProjectMember).values(role=None))
    if state == "mixed":
        member = world.db.scalars(select(ProjectMember)).first()
        assert member is not None
        member.role = "viewer"
    if state == "converted":
        world.db.add(
            AuditLog(
                event_type="user.permission_migrated",
                entity_type="user",
                entity_id=world.user("viewer").id,
                created_by=world.user("admin").id,
                actor_snapshot="示範管理員",
                created_at=utc_now(),
                before={},
                after={},
            )
        )
    world.db.commit()
    with caplog.at_level(logging.WARNING), TestClient(create_app()) as client:
        assert client.get("/api/v1/health").status_code == 200
    warnings = [
        record.getMessage()
        for record in caplog.records
        if "尚未完成權限轉換" in record.getMessage()
    ]
    assert len(warnings) == (1 if state == "legacy" else 0)
    if warnings:
        assert "docs/deployment/permission-cutover.md" in warnings[0]
        assert "viewer" not in warnings[0]
        assert str(world.project.id) not in warnings[0]


def test_fresh_database_does_not_warn(engine, caplog):
    with caplog.at_level(logging.WARNING), TestClient(create_app()) as client:
        assert client.get("/api/v1/health").status_code == 200
    assert "尚未完成權限轉換" not in caplog.text
    with Session(engine) as session:
        assert session.scalar(select(ProjectMember.id).limit(1)) is None


def test_database_check_failure_does_not_block_startup(monkeypatch, caplog):
    def unavailable():
        raise OperationalError("private-query", {}, Exception("private-url"))

    monkeypatch.setattr(
        "app.services.permission_cutover_state.get_session_factory",
        unavailable,
    )
    with caplog.at_level(logging.WARNING), TestClient(create_app()) as client:
        assert client.get("/api/v1/health").status_code == 200
    assert "無法檢查權限轉換狀態" in caplog.text
    assert "private-query" not in caplog.text
    assert "private-url" not in caplog.text


def test_database_directory_failure_does_not_block_startup(
    tmp_path, monkeypatch, caplog
):
    blocker = tmp_path / "private-database-parent"
    blocker.write_text("這是檔案，不能當資料夾", encoding="utf-8")
    monkeypatch.setenv(
        "INSPECTFLOW_DATABASE_URL", f"sqlite:///{blocker / 'data.db'}"
    )
    with caplog.at_level(logging.WARNING), TestClient(create_app()) as client:
        assert client.get("/api/v1/health").status_code == 200
    assert "無法檢查權限轉換狀態" in caplog.text
    assert str(blocker) not in caplog.text


def test_unwritable_template_storage_does_not_block_startup(
    perm_world, tmp_path, monkeypatch, caplog
):
    """樣板存不進去時其他功能照常；恢復後建立報告會補建內建樣板。"""
    blocker = tmp_path / "private-storage"
    blocker.write_text("這是檔案，不能當資料夾", encoding="utf-8")
    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(blocker / "photos")
    )
    candidates = f"/api/v1/projects/{perm_world.project.id}/report-templates"
    with caplog.at_level(logging.WARNING), TestClient(create_app()) as client:
        assert client.get("/api/v1/health").status_code == 200
    assert "內建報告樣板初始化未完成" in caplog.text
    assert str(blocker) not in caplog.text
    engineer = perm_world.client("engineer")
    assert engineer.get(candidates).json()["items"] == []

    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "photos")
    )
    with TestClient(create_app()) as client:
        assert client.get("/api/v1/health").status_code == 200
    items = engineer.get(candidates).json()["items"]
    assert [(item["is_default"], item["version"]) for item in items] == [
        (True, 1)
    ]


def test_roster_exposes_deletion_state_independent_of_username(perm_world):
    world = perm_world
    normal = world.user("viewer")
    normal.username = "deleted-legitimate"
    deleted = world.user("inspector")
    deleted.is_active = False
    deleted.deleted_at = utc_now()
    world.db.commit()
    response = world.client("manager").get(
        f"/api/v1/projects/{world.project.id}/members"
    )
    assert response.status_code == 200
    rows = {row["user_id"]: row for row in response.json()}
    assert rows[str(normal.id)]["is_deleted"] is False
    assert rows[str(deleted.id)]["is_deleted"] is True
