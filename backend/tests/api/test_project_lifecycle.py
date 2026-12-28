"""DOM-AC106：生命週期、授權、衝突與集中守門。"""

from typing import Any, cast

import pytest
from sqlalchemy import select

from app.api.errors import ErrorCode
from app.models import AuditLog
from tests.sheet_fixtures import make_sheet_task


def transition(world, state, revision, *, actor="manager", reason=None):
    """所有測試走真實交易與已登入的 API。"""
    return world.client(actor).post(
        f"/api/v1/projects/{world.project.id}/lifecycle",
        json={
            "state": state,
            "expected_revision": revision,
            "reason": reason,
        },
    )


@pytest.mark.parametrize("actor", ["manager", "admin", "all_projects_mgr"])
def test_lifecycle_round_trip(perm_world, actor):
    world = perm_world
    for state, revision, reason in [
        ("CLOSED", 0, None),
        ("ARCHIVED", 1, None),
        ("CLOSED", 2, "重新整理報告"),
        ("ACTIVE", 3, "繼續查核"),
    ]:
        response = transition(
            world, state, revision, actor=actor, reason=reason
        )
        assert response.status_code == 200, response.text
        assert response.json()["state"] == state
        assert response.json()["revision"] == revision + 1
    world.db.expire_all()
    events = world.db.scalars(
        select(AuditLog).where(
            AuditLog.project_id == world.project.id,
            AuditLog.event_type.in_(
                [
                    "project.closed",
                    "project.archived",
                    "project.restored",
                ]
            ),
        )
    ).all()
    assert len(events) == 4


def test_lifecycle_member_count_matches_project_overview(perm_world):
    """確認框的成員數與概況「啟用成員」同一口徑（DOM-R77）。"""
    from app.models import User

    world = perm_world
    stranger = world.user("viewer")
    stranger_row = world.db.get(User, stranger.id)
    stranger_row.is_active = False
    world.db.commit()
    path = f"/api/v1/projects/{world.project.id}"
    overview = world.client("manager").get(f"{path}/workflow-summary")
    lifecycle = world.client("manager").get(f"{path}/lifecycle")
    assert overview.status_code == 200, overview.text
    assert lifecycle.json()["member_count"] == overview.json()["member_count"]


def test_lifecycle_report_impact_counts_single_report(db_session):
    """真路由回完成未收錄與待核發份數；歷史／作廢收錄不計。"""
    from app.models import ReportSelection, ReportSnapshot
    from tests.api.test_report_records import _client
    from tests.db.conftest import (
        create_root_user_with_company,
        make_system_admin,
    )
    from tests.services.test_report_selection import _world

    actor = create_root_user_with_company(db_session, "DEMO-IMPACT")
    make_system_admin(actor)
    db_session.flush()
    world = _world(db_session, actor)
    client = _client(db_session, actor)
    path = f"/api/v1/projects/{world['project'].id}/lifecycle"
    before = client.get(path)
    assert before.status_code == 200, before.text
    assert before.json()["completed_unreported_task_count"] == 1
    assert before.json()["pending_issue_report_count"] == 0
    db_session.add(
        ReportSelection(
            report_id=world["report"].id,
            source_record_id=world["task_item"].id,
            selection_type="inspection_item",
            selected=True,
            display_order=0,
            created_by=actor.id,
            updated_by=actor.id,
        )
    )
    db_session.commit()
    snapshot = ReportSnapshot(
        report_id=world["report"].id,
        form_revision=1,
        source_revision_hash="0" * 64,
        snapshot_sha256="0" * 64,
        data_snapshot_json={},
        created_by=actor.id,
        updated_by=actor.id,
    )
    db_session.add(snapshot)
    db_session.flush()
    # commit 會過期 ORM 屬性；先讀好常數，避免寫一半時讀取觸發 autoflush。
    snapshot_id = snapshot.id
    actor_id = actor.id
    completed_at = world["task"].completed_at
    for status in [
        "DRAFT",
        "GENERATING",
        "PENDING_ISSUE",
        "ISSUED",
        "SUPERSEDED",
        "CANCELLED",
    ]:
        report = world["report"]
        issued = status in {"ISSUED", "SUPERSEDED"}
        report.snapshot_id = snapshot_id
        report.issued_at = completed_at if issued else None
        report.issued_by = actor_id if issued else None
        report.issued_docx_storage_key = "DEMO/issued.docx" if issued else None
        report.issued_pdf_storage_key = "DEMO/issued.pdf" if issued else None
        report.issued_docx_sha256 = "0" * 64 if issued else None
        report.issued_pdf_sha256 = "0" * 64 if issued else None
        report.status = status
        db_session.commit()
        response = client.get(path)
        assert response.status_code == 200, response.text
        expected = 1 if status in {"SUPERSEDED", "CANCELLED"} else 0
        assert response.json()["completed_unreported_task_count"] == expected
        assert response.json()["pending_issue_report_count"] == (
            1 if status == "PENDING_ISSUE" else 0
        )


@pytest.mark.parametrize(
    ("selected", "selection_type", "foreign_report"),
    [
        (True, "inspection_item", False),
        (False, "inspection_item", False),
        (True, "evidence", False),
        (True, "inspection_item", True),
    ],
)
def test_lifecycle_report_impact_counts(
    db_session, selected, selection_type, foreign_report
):
    """真路由回完成未收錄與待核發份數；歷史／作廢收錄不計。"""
    from app.models import (
        Project,
        ReportSelection,
        ReportSnapshot,
    )
    from app.services.report_state import create_draft
    from tests.api.test_report_records import _client
    from tests.db.conftest import (
        create_root_user_with_company,
        make_system_admin,
    )
    from tests.services.test_report_selection import _world
    from tests.sheet_fixtures import make_sheet_task

    actor = create_root_user_with_company(db_session, "DEMO-IMPACT")
    make_system_admin(actor)
    db_session.flush()
    world = _world(db_session, actor)
    audit = {"created_by": actor.id, "updated_by": actor.id}
    other = Project(
        project_code="DEMO-OTHER",
        name="DEMO 他專案",
        client_name="示範公司",
        site_location="DEMO",
        **audit,
    )
    db_session.add(other)
    db_session.flush()
    # 他專案已完成任務不得灌入本專案的未收錄計數。
    db_session.add(
        make_sheet_task(
            project_id=other.id,
            name="DEMO 他專案任務",
            status="COMPLETED",
            completed_at=world["task"].completed_at,
            completed_by=actor.id,
            **audit,
        )
    )
    if foreign_report:
        # 報告與系列須同專案，透過建立流程準備他專案負例。
        world["report"] = create_draft(
            db_session,
            project_id=other.id,
            template_version_id=world["report"].template_version_id,
            actor_id=actor.id,
        )
    db_session.commit()
    client = _client(db_session, actor)
    path = f"/api/v1/projects/{world['project'].id}/lifecycle"
    before = client.get(path)
    assert before.status_code == 200, before.text
    assert before.json()["completed_unreported_task_count"] == 1
    assert before.json()["pending_issue_report_count"] == 0
    db_session.add(
        ReportSelection(
            report_id=world["report"].id,
            source_record_id=world["task_item"].id,
            selection_type=selection_type,
            selected=selected,
            display_order=0,
            created_by=actor.id,
            updated_by=actor.id,
        )
    )
    db_session.commit()
    snapshot = ReportSnapshot(
        report_id=world["report"].id,
        form_revision=1,
        source_revision_hash="0" * 64,
        snapshot_sha256="0" * 64,
        data_snapshot_json={},
        created_by=actor.id,
        updated_by=actor.id,
    )
    db_session.add(snapshot)
    db_session.flush()
    # commit 會過期 ORM 屬性；先讀好常數，避免寫一半時讀取觸發 autoflush。
    snapshot_id = snapshot.id
    actor_id = actor.id
    completed_at = world["task"].completed_at
    for revision, status in enumerate(
        [
            "DRAFT",
            "GENERATING",
            "PENDING_ISSUE",
            "ISSUED",
            "SUPERSEDED",
            "CANCELLED",
        ]
    ):
        report = world["report"]
        issued = status in {"ISSUED", "SUPERSEDED"}
        report.snapshot_id = snapshot_id
        report.issued_at = completed_at if issued else None
        report.issued_by = actor_id if issued else None
        report.issued_docx_storage_key = "DEMO/issued.docx" if issued else None
        report.issued_pdf_storage_key = "DEMO/issued.pdf" if issued else None
        report.issued_docx_sha256 = "0" * 64 if issued else None
        report.issued_pdf_sha256 = "0" * 64 if issued else None
        report.status = status
        db_session.commit()
        response = client.get(path)
        assert response.status_code == 200, response.text
        reported = (
            selected
            and selection_type == "inspection_item"
            and not foreign_report
            and status not in {"SUPERSEDED", "CANCELLED"}
        )
        expected = {
            "completed_unreported_task_count": 0 if reported else 1,
            "pending_issue_report_count": (
                1 if status == "PENDING_ISSUE" and not foreign_report else 0
            ),
        }
        # GET 與 POST 都須使用同一口徑，狀態切換不得遺失新增欄位。
        changed = client.post(
            path,
            json={
                "state": "CLOSED" if revision % 2 == 0 else "ACTIVE",
                "expected_revision": revision,
                "reason": "DEMO 恢復查核",
            },
        )
        assert changed.status_code == 200, changed.text
        for key, count in expected.items():
            assert response.json()[key] == count
            assert changed.json()[key] == count


@pytest.mark.parametrize(
    "actor",
    [
        "viewer",
        "inspector",
        "engineer",
        "people_mgr",
        "template_mgr",
        "stranger",
    ],
)
def test_lifecycle_denies_other_roles(perm_world, actor):
    assert transition(perm_world, "CLOSED", 0, actor=actor).status_code == 403


def test_invalid_stale_and_reason_required(perm_world):
    world = perm_world
    assert transition(world, "ARCHIVED", 0).status_code == 409
    assert transition(world, "CLOSED", 0).status_code == 200
    assert transition(world, "ARCHIVED", 0).status_code == 409
    for reason in [None, "", "   "]:
        assert transition(world, "ACTIVE", 1, reason=reason).status_code == 422
    assert transition(world, "ACTIVE", 1, reason="補辦查核").status_code == 200


@pytest.mark.parametrize("state", ["CLOSED", "ARCHIVED"])
def test_project_writes_blocked_and_reads_preserved(perm_world, state):
    world = perm_world
    assert transition(world, "CLOSED", 0).status_code == 200
    if state == "ARCHIVED":
        assert transition(world, "ARCHIVED", 1).status_code == 200
    client = world.client("manager")
    response = client.patch(
        f"/api/v1/projects/{world.project.id}", json={"name": "不應寫入"}
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == f"project.{state.lower()}"
    assert (
        client.get(f"/api/v1/projects/{world.project.id}").status_code == 200
    )
    projects = client.get("/api/v1/me/projects").json()
    own = next(p for p in projects if p["id"] == str(world.project.id))
    assert own["lifecycle_state"] == state
    summary = client.get(
        f"/api/v1/projects/{world.project.id}/workflow-summary"
    ).json()
    assert "evidence.read_history" in summary["viewer_permission_codes"]
    assert (
        "inspection_result.read_history"
        in (summary["viewer_permission_codes"])
    )
    assert (
        "inspection_task.inspect" not in (summary["viewer_permission_codes"])
    )


def test_every_project_write_has_guard_and_inventory():
    """新增路由未盤點、移除守門，必須讓測試失敗。"""
    import json
    from pathlib import Path

    from app.api.project_lifecycle import guard_project_write
    from app.auth.access import _iter_business_routes
    from app.main import create_app

    def has_guard(deps):
        return any(
            dep.call is guard_project_write or has_guard(dep.dependencies)
            for dep in deps
        )

    actual = []
    for route, path, deps in _iter_business_routes(create_app()):
        for method in sorted(route.methods or set()):
            if method not in {"POST", "PUT", "PATCH", "DELETE"}:
                continue
            project_scoped = any(
                "{" + key + "}" in path
                for key in ("project_id", "task_id", "report_id")
            )
            policy = (
                "global"
                if not project_scoped
                else "lifecycle"
                if path.endswith("/lifecycle")
                else "companies"
                if path.endswith("/companies")
                else "read_only"
                if path == "/api/v1/projects/{project_id}/reports:expand"
                else "report"
                if "reports" in path or path.endswith("/report-defaults")
                else "inspection"
            )
            if policy in {"inspection", "report", "companies", "read_only"}:
                assert has_guard(deps), f"{method} {path} missing guard"
            row = dict(method=method, path=path, policy=policy)
            if policy == "read_only":
                row["reason"] = (
                    "Only expands report sources; no report, selection, "
                    "or idempotency write."
                )
            actual.append(row)
    actual.sort(key=lambda row: (row["path"], row["method"]))
    expected = json.loads(
        Path(__file__).with_name("project_write_routes.json").read_text()
    )
    assert actual and actual == expected


@pytest.mark.parametrize("state", ["CLOSED", "ARCHIVED"])
def test_inventory_writes_are_rejected_before_handlers(perm_world, state):
    """所有已掛載專案寫入逐條送 HTTP；不只比對依賴宣告。"""
    import json
    import re
    from pathlib import Path
    from uuid import uuid4

    world = perm_world
    actor = world.user("admin")
    world.db.flush()
    task = make_sheet_task(
        project_id=world.project.id,
        name="DEMO 任務",
        created_by=actor.id,
        updated_by=actor.id,
    )
    world.db.add(task)
    world.db.commit()
    replacements = {
        "project_id": world.project.id,
        "task_id": task.id,
    }
    assert transition(world, "CLOSED", 0).status_code == 200
    if state == "ARCHIVED":
        assert transition(world, "ARCHIVED", 1).status_code == 200
    rows = json.loads(
        Path(__file__).with_name("project_write_routes.json").read_text()
    )
    tested = 0
    for row in rows:
        if row["policy"] in {"lifecycle", "global", "read_only"}:
            continue
        path = re.sub(
            r"\{([^}]+)\}",
            lambda match: str(replacements.get(match[1], uuid4())),
            row["path"],
        )
        response = world.client("admin").request(row["method"], path, json={})
        code = response.json().get("error", {}).get("code")
        if state == "CLOSED" and row["policy"] in {"report", "companies"}:
            assert code not in {
                ErrorCode.PROJECT_CLOSED,
                ErrorCode.PROJECT_ARCHIVED,
            }, path
        else:
            assert response.status_code == 409, (path, response.text)
            assert code == f"project.{state.lower()}", path
        tested += 1
    assert tested == sum(
        row["policy"] in {"inspection", "report", "companies"} for row in rows
    )


def test_parallel_transitions_only_one_commits(perm_world, engine):
    """兩個獨立連線同時使用相同版本，只留一筆成功稽核。"""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from sqlalchemy.orm import Session

    from app.auth.dependencies import acting_as
    from app.models import Project, User
    from app.services.project_lifecycle import (
        LifecycleError,
        transition_project,
    )

    project_id = perm_world.project.id
    user_id = perm_world.user("manager").id
    barrier = Barrier(2)
    perm_world.db.rollback()

    def attempt():
        with Session(engine) as db:
            user = db.get(User, user_id)
            assert user is not None
            barrier.wait(timeout=10)
            try:
                with acting_as(user):
                    transition_project(
                        db,
                        project_id,
                        state="CLOSED",
                        expected_revision=0,
                        reason=None,
                    )
                db.commit()
                return "committed"
            except LifecycleError as exc:
                db.rollback()
                return exc.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: attempt(), range(2)))
    assert sorted(results) == ["committed", "project.lifecycle_conflict"]
    perm_world.db.expire_all()
    assert perm_world.db.get(Project, project_id).lifecycle_revision == 1
    assert (
        len(
            perm_world.db.scalars(
                select(AuditLog).where(
                    AuditLog.project_id == project_id,
                    AuditLog.event_type == "project.closed",
                )
            ).all()
        )
        == 1
    )


def test_closed_allows_real_report_draft_archived_denies(db_session):
    """結案仍能新增真實報告，封存後讀取保留、寫入拒絕。"""
    from tests.api.test_report_records import _client
    from tests.db.conftest import (
        create_root_user_with_company,
        make_system_admin,
    )
    from tests.services.test_report_selection import _world

    actor = create_root_user_with_company(db_session, "LIFECYCLE-REPORT")
    make_system_admin(actor)
    db_session.flush()
    world = _world(db_session, actor)
    client = _client(db_session, actor)
    path = f"/api/v1/projects/{world['project'].id}"
    assert (
        client.post(
            f"{path}/lifecycle",
            json={
                "state": "CLOSED",
                "expected_revision": 0,
            },
        ).status_code
        == 200
    )
    body = {"template_version_id": str(world["report"].template_version_id)}
    created = client.post(f"{path}/reports", json=body)
    assert created.status_code == 201, created.text
    assert (
        client.post(
            f"{path}/lifecycle",
            json={
                "state": "ARCHIVED",
                "expected_revision": 1,
            },
        ).status_code
        == 200
    )
    assert client.post(f"{path}/reports", json=body).status_code == 409
    assert client.get(f"{path}/reports").status_code == 200


def test_overdue_and_current_workload_count_closed_exclude_archived(
    perm_world,
):
    """ADM-R57／R62：結案仍計入逾期與目前工作量，只排除封存。"""

    from app.models import InspectionTask
    from app.services.admin_dashboard import (
        _task_counts,
        list_dashboard_engineers,
    )
    from app.services.overdue_sheets import unfinished_sheet_filters

    world = perm_world
    actor = world.user("admin")
    world.db.flush()
    world.db.add(
        make_sheet_task(
            project_id=world.project.id,
            name="DEMO 未完任務",
            status="PENDING",
            assignee_id=actor.id,
            created_by=actor.id,
            updated_by=actor.id,
        )
    )
    world.db.commit()
    for state in ["ACTIVE", "CLOSED", "ARCHIVED"]:
        world.db.expire_all()
        counts = _task_counts(world.db, project_ids={world.project.id})
        overdue_ids = world.db.scalars(
            select(InspectionTask.id).where(
                *unfinished_sheet_filters(),
                InspectionTask.project_id == world.project.id,
            )
        ).all()
        counted = state != "ARCHIVED"
        assert counts["pending_count"] == (1 if counted else 0)
        assert bool(overdue_ids) is counted
        # 同頁的「派給誰」與摘要待開始必須同一口徑。
        page = list_dashboard_engineers(
            world.db,
            user_id=actor.id,
            project_id=None,
            cursor=None,
            limit=50,
            query=None,
        )
        engineers = cast(list[dict[str, Any]], page["items"])
        assert isinstance(engineers, list)
        assigned = sum(int(row["assigned_pending_count"]) for row in engineers)
        assert assigned == counts["pending_count"]
        world.db.rollback()
        if state == "ACTIVE":
            assert transition(world, "CLOSED", 0).status_code == 200
        elif state == "CLOSED":
            assert transition(world, "ARCHIVED", 1).status_code == 200


def test_archive_waits_for_running_report_generation(db_session):
    """分段產製尚未結束時不封存，結束後才可凍結專案。"""
    from datetime import timedelta

    from app.db.clock import utc_now
    from app.models import ReportGenerationAttempt
    from tests.api.test_report_records import _client
    from tests.db.conftest import (
        create_root_user_with_company,
        make_system_admin,
    )
    from tests.services.test_report_selection import _world

    actor = create_root_user_with_company(db_session, "LIFE-RUNNING")
    make_system_admin(actor)
    db_session.flush()
    world = _world(db_session, actor)
    client = _client(db_session, actor)
    path = f"/api/v1/projects/{world['project'].id}/lifecycle"
    assert (
        client.post(
            path,
            json={
                "state": "CLOSED",
                "expected_revision": 0,
            },
        ).status_code
        == 200
    )
    now = utc_now()
    attempt = ReportGenerationAttempt(
        report_id=world["report"].id,
        idempotency_key="DEMO-running",
        status="RUNNING",
        origin_status="DRAFT",
        started_at=now,
        lease_expires_at=now + timedelta(minutes=5),
        worker_heartbeat_at=now,
        created_by=actor.id,
        updated_by=actor.id,
    )
    db_session.add(attempt)
    db_session.commit()
    response = client.post(
        path,
        json={
            "state": "ARCHIVED",
            "expected_revision": 1,
        },
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "project.generation_in_progress"
    assert client.get(path).json()["revision"] == 1
    attempt.status = "FAILED"
    attempt.finished_at = now
    db_session.commit()
    assert (
        client.post(
            path,
            json={
                "state": "ARCHIVED",
                "expected_revision": 1,
            },
        ).status_code
        == 200
    )
    assert client.get(path).json()["archived_at"].endswith("Z")


def test_archive_reclaims_expired_generation_in_same_transaction(
    db_session,
):
    """DOM-R94、RPT-R11：已過租約的產製先回收再封存，晚到者不能提交。"""
    from datetime import timedelta

    from app.db.clock import utc_now
    from app.models import ReportGenerationAttempt
    from tests.api.test_report_records import _client
    from tests.db.conftest import (
        create_root_user_with_company,
        make_system_admin,
    )
    from tests.services.test_report_selection import _world

    actor = create_root_user_with_company(db_session, "LIFE-EXPIRED")
    make_system_admin(actor)
    db_session.flush()
    world = _world(db_session, actor)
    client = _client(db_session, actor)
    path = f"/api/v1/projects/{world['project'].id}/lifecycle"
    assert (
        client.post(
            path, json={"state": "CLOSED", "expected_revision": 0}
        ).status_code
        == 200
    )
    now = utc_now()
    report = world["report"]
    report.status = "GENERATING"
    attempt = ReportGenerationAttempt(
        report_id=report.id,
        idempotency_key="DEMO-expired",
        status="RUNNING",
        origin_status="DRAFT",
        started_at=now - timedelta(days=3),
        lease_expires_at=now - timedelta(days=3, minutes=-10),
        worker_heartbeat_at=now - timedelta(days=3),
        created_by=actor.id,
        updated_by=actor.id,
    )
    db_session.add(attempt)
    db_session.commit()
    response = client.post(
        path, json={"state": "ARCHIVED", "expected_revision": 1}
    )
    assert response.status_code == 200, response.text
    db_session.expire_all()
    # 回收讓晚到的 worker 搶不到 RUNNING，封存後不會再寫入。
    assert attempt.status == "FAILED"
    assert attempt.error_code == "LEASE_EXPIRED"
    assert report.status == "DRAFT"
    events = db_session.scalars(
        select(AuditLog.event_type).where(
            AuditLog.project_id == world["project"].id
        )
    ).all()
    assert "report.generation_failed" in events
    assert "project.archived" in events


@pytest.mark.parametrize("state", ["CLOSED", "ARCHIVED"])
@pytest.mark.parametrize("read", ["detail", "preview"])
def test_report_read_recovers_stale_generation_except_when_archived(
    db_session, state, read
):
    """RPT-R25：封存後報告全部凍結，讀取只回報狀態、不寫入。

    結案專案的行為不變：讀取時順手回收已過租約的產製。
    """
    from datetime import timedelta

    from app.db.clock import utc_now
    from app.models import ReportGenerationAttempt
    from tests.api.test_report_records import _client
    from tests.db.conftest import (
        create_root_user_with_company,
        make_system_admin,
    )
    from tests.services.test_report_selection import _world

    actor = create_root_user_with_company(db_session, f"LR-{state[:3]}")
    make_system_admin(actor)
    db_session.flush()
    world = _world(db_session, actor)
    client = _client(db_session, actor)
    path = f"/api/v1/projects/{world['project'].id}/lifecycle"
    revision = 0
    for target in ("CLOSED", "ARCHIVED"):
        response = client.post(
            path, json={"state": target, "expected_revision": revision}
        )
        assert response.status_code == 200, response.text
        revision += 1
        if target == state:
            break
    now = utc_now()
    report = world["report"]
    report.status = "GENERATING"
    attempt = ReportGenerationAttempt(
        report_id=report.id,
        idempotency_key="DEMO-read-expired",
        status="RUNNING",
        origin_status="DRAFT",
        started_at=now - timedelta(days=3),
        lease_expires_at=now - timedelta(days=3, minutes=-10),
        worker_heartbeat_at=now - timedelta(days=3),
        created_by=actor.id,
        updated_by=actor.id,
    )
    db_session.add(attempt)
    db_session.commit()
    suffix = "" if read == "detail" else "/preview.pdf"
    client.get(
        f"/api/v1/projects/{world['project'].id}/reports/{report.id}{suffix}"
    )
    db_session.expire_all()
    recovered = (
        "report.generation_failed"
        in db_session.scalars(
            select(AuditLog.event_type).where(
                AuditLog.project_id == world["project"].id
            )
        ).all()
    )
    if state == "ARCHIVED":
        assert attempt.status == "RUNNING"
        assert report.status == "GENERATING"
        assert not recovered
    else:
        assert attempt.status == "FAILED"
        assert attempt.error_code == "LEASE_EXPIRED"
        assert report.status == "DRAFT"
        assert recovered


@pytest.mark.parametrize("state", ["ACTIVE", "CLOSED", "ARCHIVED"])
def test_report_read_marks_stale_preview_except_when_archived(
    db_session, state
):
    """RPT-R25：封存專案的讀取不寫入；進行中與結案照舊標記預覽過期。"""
    from tests.api.test_report_records import _client
    from tests.db.conftest import (
        create_root_user_with_company,
        make_system_admin,
    )
    from tests.services.test_report_selection import (
        _workflow_generated_snapshot,
        _world,
    )

    actor = create_root_user_with_company(db_session, f"LS-{state[:3]}")
    make_system_admin(actor)
    db_session.flush()
    world = _world(db_session, actor)
    report = world["report"]
    _workflow_generated_snapshot(db_session, report, actor)
    db_session.commit()
    client = _client(db_session, actor)
    path = f"/api/v1/projects/{world['project'].id}/lifecycle"
    steps = {
        "ACTIVE": [],
        "CLOSED": ["CLOSED"],
        "ARCHIVED": ["CLOSED", "ARCHIVED"],
    }
    for revision, target in enumerate(steps[state]):
        response = client.post(
            path, json={"state": target, "expected_revision": revision}
        )
        assert response.status_code == 200, response.text
    assert report.preview_stale is False
    detail = client.get(
        f"/api/v1/projects/{world['project'].id}/reports/{report.id}"
    )
    assert detail.status_code == 200, detail.text
    db_session.expire_all()
    assert report.preview_stale is (state != "ARCHIVED")


def test_report_named_deployment_prefix_does_not_allow_inspection_write(
    perm_world,
):
    """部署在含 reports 的子路徑也不能繞過結案查核守門。"""
    from fastapi.testclient import TestClient

    world = perm_world
    assert transition(world, "CLOSED", 0).status_code == 200
    existing = world.client("manager")
    with TestClient(
        existing.app, root_path="/reports", base_url="https://testserver"
    ) as client:
        client.cookies.update(existing.cookies)
        response = client.patch(
            f"/api/v1/projects/{world.project.id}", json={"name": "不應更新"}
        )
        assert response.status_code == 409, response.text
        assert response.json()["error"]["code"] == "project.closed"
