"""RPT-AC25：專案報告挑選預覽 API 契約。"""

from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.api.v1 import report_preview
from app.auth.access import require_login_access
from app.auth.dependencies import get_db
from app.main import create_app
from app.models import (
    InspectionTask,
    Project,
    ProjectMember,
    ProjectMemberRole,
    Report,
    ReportSelection,
    Role,
    RolePermission,
    User,
    UserModulePermission,
)
from tests.db.conftest import create_root_user_with_company, make_system_admin
from tests.services.test_report_selection import _world


def test_production_report_preview_is_read_only_and_hides_storage_keys(
    db_session,
):
    operator = create_root_user_with_company(db_session, "RPT1090PRE")
    make_system_admin(operator)
    db_session.flush()
    world = _world(db_session, operator)
    world["photo"].caption = "照片註記回歸1144"
    world["overview"].caption = None
    db_session.flush()
    app = create_app()

    def override_db():
        return db_session

    def override_user() -> User:
        return operator

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[require_login_access] = override_user
    client = TestClient(app, base_url="https://testserver")
    reports_before = db_session.scalar(
        select(func.count()).select_from(Report)
    )
    selections_before = db_session.scalar(
        select(func.count()).select_from(ReportSelection)
    )

    response = client.get(
        f"/api/v1/projects/{world['project'].id}/report-preview/sources"
    )

    assert response.status_code == 200, response.text
    source = next(
        row
        for row in response.json()["items"]
        if row["id"] == str(world["task_item"].id)
    )
    assert source["eligible"] is True
    # R2 產製需要逐層勾選：來源要帶出 result 與 measurement 的 id。
    point = next(
        row for row in source["points"] if row["id"] == str(world["point"].id)
    )
    assert point["result_id"] == str(world["result"].id)
    assert point["measurement_ids"] == [str(world["measurement"].id)]
    assert source["photos"]
    captions = {row["id"]: row["caption"] for row in source["photos"]}
    assert captions[str(world["photo"].id)] == "照片註記回歸1144"
    assert captions[str(world["overview"].id)] is None
    assert all("storage_key" not in str(row) for row in source["photos"])
    assert all("sha256" not in str(row) for row in source["photos"])
    assert db_session.scalar(select(func.count()).select_from(Report)) == (
        reports_before
    )
    assert (
        db_session.scalar(select(func.count()).select_from(ReportSelection))
        == selections_before
    )


@pytest.mark.parametrize(
    "active,membership,project_permission,module_permission",
    [
        (False, True, True, True),
        (True, False, True, True),
        (True, True, False, True),
        (True, True, True, False),
    ],
)
def test_report_preview_requires_all_existing_read_gates(
    db_session,
    monkeypatch,
    active,
    membership,
    project_permission,
    module_permission,
):
    operator = create_root_user_with_company(db_session, "RPT1090DEN")
    make_system_admin(operator)
    db_session.flush()
    world = _world(db_session, operator)
    project_id = world["project"].id
    access = SimpleNamespace(
        is_admin=False,
        is_active=active,
        project_memberships={project_id} if membership else set(),
        project_permissions=(
            {"inspection_result.read"} if project_permission else set()
        ),
        module_permissions={"inspection.use"} if module_permission else set(),
    )
    monkeypatch.setattr(
        report_preview,
        "calculate_effective_access",
        lambda *_args, **_kwargs: access,
    )
    app = create_app()

    def override_db():
        return db_session

    def override_user() -> User:
        return operator

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[require_login_access] = override_user
    client = TestClient(app, base_url="https://testserver")

    response = client.get(
        f"/api/v1/projects/{project_id}/report-preview/sources"
    )

    assert response.status_code == 403


def test_report_preview_hides_draft_sources_without_task_read(
    db_session, monkeypatch
):
    operator = create_root_user_with_company(db_session, "RPT1090DRF")
    make_system_admin(operator)
    db_session.flush()
    world = _world(db_session, operator)
    db_session.get(InspectionTask, world["task_item"].task_id).status = "DRAFT"
    db_session.flush()
    project_id = world["project"].id
    access = SimpleNamespace(
        is_admin=False,
        is_active=True,
        project_memberships={project_id},
        project_permissions={"inspection_result.read"},
        module_permissions={"inspection.use"},
    )
    monkeypatch.setattr(
        report_preview,
        "calculate_effective_access",
        lambda *_args, **_kwargs: access,
    )
    app = create_app()

    def override_db():
        return db_session

    def override_user() -> User:
        return operator

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[require_login_access] = override_user
    client = TestClient(app, base_url="https://testserver")

    response = client.get(
        f"/api/v1/projects/{project_id}/report-preview/sources"
    )

    assert response.status_code == 200, response.text
    assert all(
        row["task_id"] != str(world["task_item"].task_id)
        for row in response.json()["items"]
    )


def test_report_preview_date_filters_use_taiwan_calendar_days(db_session):
    operator = create_root_user_with_company(db_session, "RPT1090DATE")
    make_system_admin(operator)
    db_session.flush()
    world = _world(db_session, operator)
    task = db_session.get(InspectionTask, world["task_item"].task_id)
    # 台灣 12/1 07:59 是 UTC 11/30 23:59，必須屬於台灣 12/1。
    task.completed_at = datetime(2026, 11, 30, 23, 59, tzinfo=UTC)
    db_session.flush()
    app = create_app()

    def override_db():
        return db_session

    def override_user() -> User:
        return operator

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[require_login_access] = override_user
    client = TestClient(app, base_url="https://testserver")
    same_day = client.get(
        f"/api/v1/projects/{world['project'].id}/report-preview/sources",
        params={
            "completed_from": "2026-12-01",
            "completed_to": "2026-12-01",
        },
    )
    assert same_day.status_code == 200, same_day.text
    assert any(
        row["id"] == str(world["task_item"].id)
        for row in same_day.json()["items"]
    )
    next_day_only = client.get(
        f"/api/v1/projects/{world['project'].id}/report-preview/sources",
        params={"completed_from": "2026-12-02"},
    )
    assert next_day_only.status_code == 200, next_day_only.text
    assert next_day_only.json()["items"] == []
    reversed_range = client.get(
        f"/api/v1/projects/{world['project'].id}/report-preview/sources",
        params={
            "completed_from": "2026-12-02",
            "completed_to": "2026-12-01",
        },
    )
    assert reversed_range.status_code == 422
    mixed_timezone = client.get(
        f"/api/v1/projects/{world['project'].id}/report-preview/sources",
        params={
            "completed_from": "2026-12-01T00:00:00",
            "completed_to": "2026-12-01T23:59:59Z",
        },
    )
    assert mixed_timezone.status_code == 422
    naive_single_bound = client.get(
        f"/api/v1/projects/{world['project'].id}/report-preview/sources",
        params={"completed_from": "2026-12-01T00:00:00"},
    )
    assert naive_single_bound.status_code == 422
    one_sided_aware = client.get(
        f"/api/v1/projects/{world['project'].id}/report-preview/sources",
        params={"completed_from": "2026-12-01T00:00:00Z"},
    )
    assert one_sided_aware.status_code == 200, one_sided_aware.text
    assert one_sided_aware.json()["items"] == []
    prior_aware = client.get(
        f"/api/v1/projects/{world['project'].id}/report-preview/sources",
        params={"completed_from": "2026-11-30T00:00:00Z"},
    )
    assert prior_aware.status_code == 200, prior_aware.text
    assert any(
        row["id"] == str(world["task_item"].id)
        for row in prior_aware.json()["items"]
    )


def test_report_preview_taiwan_day_boundaries_are_inclusive(db_session):
    operator = create_root_user_with_company(db_session, "RPTDATEEDGE")
    make_system_admin(operator)
    db_session.flush()
    world = _world(db_session, operator)
    task = db_session.get(InspectionTask, world["task_item"].task_id)
    app = create_app()
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[require_login_access] = lambda: operator
    client = TestClient(app, base_url="https://testserver")
    url = f"/api/v1/projects/{world['project'].id}/report-preview/sources"

    for instant, expected in (
        (datetime(2026, 11, 30, 16, 0, tzinfo=UTC), True),
        (datetime(2026, 12, 1, 15, 59, 59, 999999, tzinfo=UTC), True),
        (datetime(2026, 11, 30, 15, 59, 59, 999999, tzinfo=UTC), False),
        (datetime(2026, 12, 1, 16, 0, tzinfo=UTC), False),
    ):
        task.completed_at = instant
        db_session.flush()
        response = client.get(
            url,
            params={
                "completed_from": "2026-12-01",
                "completed_to": "2026-12-01",
            },
        )
        assert response.status_code == 200, response.text
        included = any(
            row["id"] == str(world["task_item"].id)
            for row in response.json()["items"]
        )
        assert included is expected


def test_non_admin_member_reads_only_granted_project_sources(db_session):
    owner = create_root_user_with_company(db_session, "RPT1090OWN")
    make_system_admin(owner)
    db_session.flush()
    world = _world(db_session, owner)
    operator = create_root_user_with_company(db_session, "RPT1090MEM")
    role = Role(
        name="RPT1090-reader",
        created_by=owner.id,
        updated_by=owner.id,
        permission_codes=[
            RolePermission(code="inspection_result.read"),
        ],
    )
    member = ProjectMember(
        project_id=world["project"].id,
        user_id=operator.id,
        created_by=owner.id,
        updated_by=owner.id,
        role_assignments=[ProjectMemberRole(role=role)],
    )
    db_session.add_all(
        [
            operator,
            role,
            member,
            UserModulePermission(
                user_id=operator.id,
                permission_code="inspection.use",
                source="manual",
            ),
        ]
    )
    db_session.flush()
    app = create_app()

    def override_db():
        return db_session

    def override_user() -> User:
        return operator

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[require_login_access] = override_user
    client = TestClient(app, base_url="https://testserver")
    response = client.get(
        f"/api/v1/projects/{world['project'].id}/report-preview/sources"
    )
    assert response.status_code == 200, response.text
    assert any(
        row["id"] == str(world["task_item"].id)
        for row in response.json()["items"]
    )
    assert not db_session.get(User, operator.id).is_admin
    other_project = Project(
        project_code="RPT1090OTH",
        name="另一個專案",
        client_name="合成業主",
        site_location="合成地點",
        created_by=owner.id,
        updated_by=owner.id,
    )
    db_session.add(other_project)
    db_session.flush()
    cross_project = client.get(
        f"/api/v1/projects/{other_project.id}/report-preview/sources"
    )
    assert cross_project.status_code == 403
