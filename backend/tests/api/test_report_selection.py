"""RPT-AC01～AC05：獨立掛載 T3 子 router 驗證 HTTP 契約。"""

from fastapi.testclient import TestClient

from app.api.v1.report_selection import router
from app.auth.access import require_login_access
from app.auth.dependencies import get_db
from app.main import create_app
from app.models import User
from tests.db.conftest import create_root_user_with_company, make_system_admin
from tests.services.test_report_selection import _world


def test_report_selection_subrouter_lists_sources_and_saves_selection(
    db_session,
):
    operator = create_root_user_with_company(db_session, "RPT900API")
    make_system_admin(operator)
    db_session.flush()
    world = _world(db_session, operator)
    app = create_app()
    app.include_router(router, prefix="/api/v1")

    def override_db():
        return db_session

    def override_user() -> User:
        return operator

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[require_login_access] = override_user
    client = TestClient(app, base_url="https://testserver")
    report_id = str(world["report"].id)

    response = client.get(f"/api/v1/reports/{report_id}/sources")
    assert response.status_code == 200, response.text
    source = next(
        row
        for row in response.json()["items"]
        if row["id"] == str(world["task_item"].id)
    )
    assert source["eligible"] is True
    body = {
        "selections": [
            {
                "selection_type": "inspection_item",
                "source_record_id": str(world["task_item"].id),
                "selected": True,
            },
            {
                "selection_type": "inspection_point",
                "source_record_id": str(world["point"].id),
                "selected": True,
            },
        ]
    }
    saved = client.put(f"/api/v1/reports/{report_id}/selections", json=body)
    assert saved.status_code == 200, saved.text
    assert saved.json()["form_revision"] == 2


def test_report_sources_rejects_user_without_project_access(db_session):
    owner = create_root_user_with_company(db_session, "RPT900OWN")
    make_system_admin(owner)
    db_session.flush()
    world = _world(db_session, owner)
    outsider = create_root_user_with_company(db_session, "RPT900OUT")
    db_session.flush()
    app = create_app()
    app.include_router(router, prefix="/api/v1")

    def override_db():
        return db_session

    def override_user() -> User:
        return outsider

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[require_login_access] = override_user
    client = TestClient(app, base_url="https://testserver")
    response = client.get(
        f"/api/v1/reports/{world['report'].id}/sources"
    )
    assert response.status_code == 403
