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
    response = client.get(f"/api/v1/reports/{world['report'].id}/sources")
    assert response.status_code == 403


def _report_text_client(db_session, operator):
    # /text 與 /form 共用稽核後，HTTP 測試須經真實登入綁定操作者。
    from app.auth.sessions import SESSION_COOKIE_NAME, create_session

    app = create_app()
    app.include_router(router, prefix="/api/v1")
    app.dependency_overrides[get_db] = lambda: db_session
    client = TestClient(app, base_url="https://testserver")
    _, token = create_session(db_session, operator)
    db_session.commit()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return client


def test_report_text_update_drops_legacy_keys_outside_catalog(db_session):
    """舊資料含目錄外鍵時仍可儲存：合併時丟棄，不讓報告永遠 422。"""
    operator = create_root_user_with_company(db_session, "RPT1186LEG")
    make_system_admin(operator)
    db_session.flush()
    world = _world(db_session, operator)
    report = world["report"]
    report.text_overrides_json = {
        "form.note": "舊的自由鍵",
        "header.project.name": "舊工程名",
        "header.company.client": "x" * 3000,
        "header.project.business_number": 123,
    }
    db_session.flush()
    client = _report_text_client(db_session, operator)

    response = client.patch(
        f"/api/v1/reports/{report.id}/text",
        json={"text_overrides": {"header.project.location": "新地點"}},
    )

    assert response.status_code == 200, response.text
    db_session.refresh(report)
    assert report.text_overrides_json == {
        "header.project.name": "舊工程名",
        "header.project.location": "新地點",
    }


def test_report_text_update_is_scoped_and_view_model_uses_overrides(
    db_session,
):
    from app.services.report_state import create_draft
    from app.services.report_view_model import build_report_view_model
    from tests.services.test_report_selection import _NOW

    operator = create_root_user_with_company(db_session, "RPT900TXT")
    make_system_admin(operator)
    db_session.flush()
    world = _world(db_session, operator)
    report = world["report"]
    from app.services.report_selection import save_report_selections

    # 空勾選不能產生預覽，這裡只驗文字覆寫，先勾一個項目。
    save_report_selections(
        db_session,
        report.id,
        operator.id,
        [
            {
                "selection_type": "inspection_item",
                "source_record_id": world["task_item"].id,
                "selected": True,
            }
        ],
    )
    other = create_draft(
        db_session,
        project_id=report.project_id,
        template_version_id=report.template_version_id,
        actor_id=operator.id,
    )
    client = _report_text_client(db_session, operator)
    before = report.form_revision

    response = client.patch(
        f"/api/v1/reports/{report.id}/text",
        json={
            "name_override": "本報告名稱",
            "text_overrides": {"header.project.name": "本報告工程"},
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["form_revision"] == before + 1
    assert report.preview_stale is True
    view = build_report_view_model(
        db_session,
        report.id,
        generated_by=operator.id,
        generated_at=_NOW,
    )
    assert view["report"]["name"] == "本報告名稱"
    assert view["report"]["text_fields"] == {
        "header.project.name": "本報告工程"
    }
    assert other.name_override is None
    assert other.text_overrides_json == {}
    assert world["result"].outcome == "PASS"
    assert world["measurement"].value == "12.5"
    assert world["photo"].caption == "項次照片註記"


def test_report_text_rejects_result_measurement_and_photo_paths(db_session):
    operator = create_root_user_with_company(db_session, "RPT900ROTXT")
    make_system_admin(operator)
    db_session.flush()
    world = _world(db_session, operator)
    client = _report_text_client(db_session, operator)
    payloads = [
        {"results": "PASS"},
        {"text_overrides": {"form.inspection_items[0].result": "FAIL"}},
        {"text_overrides": {"form.measurements[0].value": "99"}},
        {"text_overrides": {"form.photos[0].caption": "替換照片"}},
        {"text_overrides": {"form.實測值": "99"}},
    ]

    for body in payloads:
        response = client.patch(
            f"/api/v1/reports/{world['report'].id}/text", json=body
        )
        assert response.status_code == 422, response.text
        assert "查核結果、實測值與照片不可" in response.text


def test_report_text_rejects_non_string_values_and_unknown_fields(db_session):
    operator = create_root_user_with_company(db_session, "RPT900TYPE")
    make_system_admin(operator)
    db_session.flush()
    world = _world(db_session, operator)
    client = _report_text_client(db_session, operator)
    payloads = [
        {"text_overrides": {"form.note": 12}},
        {"text_overrides": {"form.note": {"result": "FAIL"}}},
        {"text_overrides": {"form.note": ["測試"]}},
        {"text_overrides": {"inspection_items.result": "FAIL"}},
    ]

    for body in payloads:
        response = client.patch(
            f"/api/v1/reports/{world['report'].id}/text", json=body
        )
        assert response.status_code == 422, response.text
