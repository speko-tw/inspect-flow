"""IP-AC32～37、TPL-AC44：自建項目的真 API、授權及原子性。"""

from copy import deepcopy
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.main import create_app
from app.models import (
    AuditLog,
    Project,
    ProjectEvidenceRequirement,
    ProjectInspectionItem,
    ProjectInspectionPoint,
    ProjectMeasurementField,
    ProjectMember,
    ProjectNumericStandard,
    ProjectTextStandard,
    User,
)
from tests.api.test_inspection_planning_api import (
    _patch_item_from_open_version,
)
from tests.db.conftest import create_root_user_with_company
from tests.fixed_roles import set_member_role


def creation_world(db, make_client):
    """內業是專案工程師，沒有任何範本管理權。"""
    admin = create_root_user_with_company(db, "CREATE1065ADMIN")
    admin.is_admin = True
    office = create_root_user_with_company(db, "CREATE1065OFFICE")
    project = Project(
        project_code="CREATE1065",
        name="直接建立驗收",
        client_name="示範業主",
        site_location="示範工地",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db.add_all(
        [
            project,
        ]
    )
    db.flush()
    db.add(
        ProjectMember(
            project_id=project.id,
            user_id=office.id,
            created_by=admin.id,
            updated_by=admin.id,
            role="engineer",
        )
    )
    pass
    db.commit()
    clients = {}
    tokens = {}
    for name, actor in (("admin", admin), ("office", office)):
        token = create_session(db, actor)[1]
        client = make_client()
        client.cookies.set(SESSION_COOKIE_NAME, token)
        clients[name] = client
        tokens[name] = token
    db.commit()
    error_office = TestClient(
        create_app(),
        base_url="https://testserver",
        raise_server_exceptions=False,
    )
    error_office.cookies.set(SESSION_COOKIE_NAME, tokens["office"])
    return SimpleNamespace(
        project_id=project.id,
        office_id=office.id,
        admin_id=admin.id,
        admin=clients["admin"],
        office=clients["office"],
        error_office=error_office,
    )


@pytest.fixture
def world(db_session, make_client):
    return creation_world(db_session, make_client)


def item_body(title="  現場自建項目  "):
    """兩個項次涵蓋數值綁定、文字標準、欄位順序與照片需求。"""
    number_id = str(uuid4())
    return {
        "title": title,
        "instruction": "依現場需求查核",
        "inspection_points": [
            {
                "sequence": 1,
                "title": "厚度",
                "instruction": "量測三處",
                "numeric_standard": {
                    "value": "10",
                    "condition": ">=",
                    "tolerance": "0.5",
                    "unit": "mm",
                    "measurement_field_client_id": number_id,
                },
                "measurement_fields": [
                    {
                        "client_id": number_id,
                        "name": "實測厚度",
                        "field_type": "number",
                    },
                    {
                        "client_id": str(uuid4()),
                        "name": "查核備註",
                        "field_type": "text",
                    },
                ],
                "evidence_requirements": [{"min_count": 2}],
            },
            {
                "sequence": 2,
                "title": "外觀",
                "instruction": "逐面檢查",
                "text_standard": {"text": "不得破損"},
                "measurement_fields": [],
                "evidence_requirements": [{"min_count": 1}],
            },
        ],
    }


def path(world):
    return f"/api/v1/projects/{world.project_id}/inspection-items"


def create_sheet(world, *, name, checklist_id):
    """以新開單入口建立草稿，讓自建檢查表進入真實 Task 快照。"""
    response = world.office.post(
        f"/api/v1/projects/{world.project_id}/inspection-tasks:create-batch",
        json={
            "mode": "DRAFT",
            "rows": [
                {
                    "name": name,
                    "inspection_type": "TEST",
                    "system": {"name": "DEMO"},
                    "checklist_id": str(checklist_id),
                    "locations": [{"zone_id": None}],
                }
            ],
        },
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 201, response.text
    sheet = response.json()["items"][0]["sheet"]
    detail = world.office.get(f"/api/v1/inspection-tasks/{sheet['id']}")
    assert detail.status_code == 200, detail.text
    return detail.json()


def source_is_null(data):
    """自建項目沒有範本來源；重複的舊欄位已從契約移除。"""
    assert data["source"] is None
    for key in (
        "source_template_name",
        "source_category_name",
        "source_system_name",
        "applied_at",
    ):
        assert key not in data


def counts(engine):
    """新交易檢查父子列及建立事件，不依賴請求內的 ORM 快取。"""
    with Session(engine) as db:
        values = [
            db.scalar(select(func.count()).select_from(model))
            for model in (
                ProjectInspectionItem,
                ProjectInspectionPoint,
                ProjectTextStandard,
                ProjectNumericStandard,
                ProjectMeasurementField,
                ProjectEvidenceRequirement,
            )
        ]
        values.append(
            db.scalar(
                select(func.count())
                .select_from(AuditLog)
                .where(
                    AuditLog.event_type == "project_inspection_item.created"
                )
            )
        )
        return values


def test_office_can_create_complete_item_and_task(world, db_session, engine):
    """沒有範本權限仍能建立、列出、配號及用自建來源產生完整快照。"""
    first = world.office.post(path(world), json=item_body("既有停用項目"))
    assert first.status_code == 201, first.text
    row = db_session.get(ProjectInspectionItem, UUID(first.json()["id"]))
    row.sequence = 8
    row.is_active = False
    db_session.commit()
    result = world.office.post(path(world), json=item_body())
    assert result.status_code == 201, result.text
    data = result.json()
    assert data["title"] == "現場自建項目"
    assert data["is_active"] is True
    db_session.refresh(db_session.get(ProjectInspectionItem, UUID(data["id"])))
    assert (
        db_session.get(ProjectInspectionItem, UUID(data["id"])).sequence == 9
    )
    source_is_null(data)
    point = data["inspection_points"][0]
    assert [f["name"] for f in point["measurement_fields"]] == [
        "實測厚度",
        "查核備註",
    ]
    assert (
        point["numeric_standard"]["measurement_field_id"]
        == (point["measurement_fields"][0]["id"])
    )
    assert point["evidence_requirements"][0]["min_count"] == 2
    assert data["inspection_points"][1]["text_standard"]["text"] == "不得破損"
    listed = world.office.get(path(world))
    assert listed.status_code == 200, listed.text
    assert (
        next(i for i in listed.json()["items"] if i["id"] == data["id"])[
            "source"
        ]
        is None
    )
    task = create_sheet(
        world, name="可查核的自建項目", checklist_id=data["id"]
    )
    assert task["checklist"]["title"] == data["title"]
    assert len(task["points"]) == 2
    with Session(engine) as db:
        saved = db.get(ProjectInspectionItem, UUID(data["id"]))
        assert saved is not None
        assert saved.standard_revision == 1
        events = db.scalars(
            select(AuditLog).where(
                AuditLog.entity_id == saved.id,
                AuditLog.event_type == "project_inspection_item.created",
            )
        ).all()
        assert len(events) == 1
        event = events[0]
        assert event.project_id == world.project_id
        assert event.created_by == world.office_id
        assert event.before is None
        assert event.after == {
            "project_id": str(world.project_id),
            "title": data["title"],
        }
        assert event.entity_type == "project_inspection_item"


@pytest.mark.parametrize("condition", ["<", ">"])
def test_strict_conditions_flow_from_item_to_task_snapshot(world, condition):
    """TPL-R06：嚴格比較存入專案項次，並原樣進入任務快照（兩張表的 CHECK）。"""
    body = item_body()
    numeric = body["inspection_points"][0]["numeric_standard"]
    numeric.update({"condition": condition, "value": "1", "tolerance": None})
    created = world.office.post(path(world), json=body)
    assert created.status_code == 201, created.text
    data = created.json()
    assert (
        data["inspection_points"][0]["numeric_standard"]["condition"]
        == condition
    )
    task = create_sheet(world, name="嚴格比較任務", checklist_id=data["id"])
    detail = world.office.get(f"/api/v1/inspection-tasks/{task['id']}").json()
    assert detail["points"][0]["numeric_standard"]["condition"] == condition


def test_unknown_numeric_condition_is_still_rejected(world, engine):
    body = item_body()
    body["inspection_points"][0]["numeric_standard"]["condition"] = "!="
    result = world.office.post(path(world), json=body)
    assert result.status_code == 422, result.text
    assert counts(engine) == [0] * 7


@pytest.mark.parametrize("active", [True, False])
def test_duplicate_names_include_inactive_and_unicode_casefold(
    world, db_session, engine, active
):
    created = world.office.post(path(world), json=item_body("Straße"))
    assert created.status_code == 201, created.text
    row = db_session.get(ProjectInspectionItem, UUID(created.json()["id"]))
    row.is_active = active
    db_session.commit()
    before = counts(engine)
    result = world.office.post(path(world), json=item_body("  STRASSE  "))
    assert result.status_code == 409, result.text
    assert result.json()["error"]["code"] == (
        "project_inspection_item.duplicate_name"
        if active
        else "project_inspection_item.inactive_name"
    )
    assert result.json()["error"]["details"] == ["STRASSE"]
    assert counts(engine) == before


@pytest.mark.parametrize("missing", ["edit", "no_role", "other_project"])
def test_creation_permission_boundary(world, db_session, engine, missing):
    # 新增項目限專案工程師以上（project_inspection_item.edit）。
    if missing == "edit":
        set_member_role(
            db_session,
            project_id=world.project_id,
            user_id=world.office_id,
            role="inspector",
        )
    elif missing == "no_role":
        set_member_role(
            db_session,
            project_id=world.project_id,
            user_id=world.office_id,
            role=None,
        )
    url = (
        path(world)
        if missing != "other_project"
        else (f"/api/v1/projects/{uuid4()}/inspection-items")
    )
    result = world.office.post(url, json=item_body())
    assert result.status_code == 403, result.text
    assert counts(engine) == [0] * 7


def test_admin_bypass_and_missing_project(world):
    result = world.admin.post(path(world), json=item_body("管理者建立"))
    assert result.status_code == 201, result.text
    missing = world.admin.post(
        f"/api/v1/projects/{uuid4()}/inspection-items",
        json=item_body("不存在專案"),
    )
    assert missing.status_code == 404, missing.text


@pytest.mark.parametrize(
    "invalid,expected_path",
    [
        ("blank", "/title"),
        ("title_limit", "/title"),
        ("instruction_limit", "/instruction"),
        ("points_limit", "/inspection_points"),
        ("sequence", "/inspection_points/0/sequence"),
        ("photos", "/inspection_points/0/evidence_requirements"),
        ("client_id", "/inspection_points/0/measurement_fields/0/client_id"),
        (
            "binding",
            "/inspection_points/0/numeric_standard/measurement_field_client_id",
        ),
    ],
)
def test_creation_validation_has_fields_and_no_partial_write(
    world, engine, invalid, expected_path
):
    body = item_body()
    points = body["inspection_points"]
    if invalid == "blank":
        body["title"] = "   "
    elif invalid == "title_limit":
        body["title"] = "x" * 257
    elif invalid == "instruction_limit":
        body["instruction"] = "x" * 2001
    elif invalid == "points_limit":
        body["inspection_points"] = [deepcopy(points[0])] * 201
    elif invalid == "sequence":
        points[1]["sequence"] = points[0]["sequence"]
    elif invalid == "photos":
        points[0]["evidence_requirements"] = []
    elif invalid == "client_id":
        points[0]["measurement_fields"][1]["client_id"] = points[0][
            "measurement_fields"
        ][0]["client_id"]
    elif invalid == "binding":
        points[0]["numeric_standard"]["measurement_field_client_id"] = str(
            uuid4()
        )
    result = world.office.post(path(world), json=body)
    assert result.status_code == 422, result.text
    assert expected_path in {
        f["path"] for f in result.json()["error"]["fields"]
    }
    assert counts(engine) == [0] * 7


def test_audit_failure_rolls_back_item_all_children_and_event(
    world, engine, monkeypatch
):
    from app.services import project_inspection_items as service

    original = service.record_audit_event

    def fail_after_write(*args, **kwargs):
        original(*args, **kwargs)
        args[0].flush()
        raise RuntimeError("1065 audit failure")

    monkeypatch.setattr(service, "record_audit_event", fail_after_write)
    result = world.error_office.post(path(world), json=item_body())
    assert result.status_code == 500, result.text
    assert counts(engine) == [0] * 7


def content_fingerprint(data):
    """比較內容與綁定位置，排除每次複製必須不同的實體識別。"""
    points = []
    for point in data["inspection_points"]:
        fields = point["measurement_fields"]
        identifiers = [
            f.get("id", f.get("client_id", f.get("logical_id")))
            for f in fields
        ]
        assert None not in identifiers
        numeric = point.get("numeric_standard")
        if numeric is not None:
            numeric = {
                **{
                    key: numeric.get(key)
                    for key in (
                        "condition",
                        "value",
                        "tolerance",
                        "unit",
                        "range_form",
                        "lower_bound",
                        "upper_bound",
                    )
                },
                "bound_index": identifiers.index(
                    numeric.get(
                        "measurement_field_id",
                        numeric.get(
                            "measurement_field_client_id",
                            numeric.get("measurement_field_logical_id"),
                        ),
                    )
                ),
            }
        normalized_fields = []
        for index, field in enumerate(fields):
            unit = field.get("unit")
            # TPL-R17：讀取面可展開單位，建議快照由數值標準持有單位。
            if numeric is not None and index == numeric["bound_index"]:
                assert unit in (None, numeric["unit"])
                unit = numeric["unit"]
            normalized_fields.append(
                {
                    "name": field["name"],
                    "field_type": field["field_type"],
                    "unit": unit,
                }
            )
        points.append(
            {
                "sequence": point["sequence"],
                "title": point["title"],
                "instruction": point["instruction"],
                "numeric": numeric,
                "text": point.get("text_standard"),
                "fields": normalized_fields,
                "photos": [
                    {
                        key: e.get(key)
                        for key in (
                            "evidence_type",
                            "required",
                            "min_count",
                            "max_count",
                        )
                    }
                    for e in point["evidence_requirements"]
                ],
            }
        )
    return data["title"], data["instruction"], points


def test_null_source_can_be_saved_proposed_and_approved(world):
    """TPL-AC44：來源不必是範本；兩條入庫路徑內容一致且保持獨立。"""
    result = world.office.post(path(world), json=item_body())
    assert result.status_code == 201, result.text
    source = result.json()
    expected = content_fingerprint(source)
    category = world.admin.post(
        "/api/v1/template-categories", json={"name": "自建項目入庫驗收"}
    )
    assert category.status_code == 201, category.text
    category_id = category.json()["id"]
    systems = []
    for title in ("直接存入", "建議核准"):
        system = world.admin.post(
            f"/api/v1/template-categories/{category_id}/systems",
            json={"name": title},
        )
        assert system.status_code == 201, system.text
        systems.append(system.json()["id"])
    save_url = f"/api/v1/projects/{world.project_id}/templates"
    payload = {
        "project_inspection_item_id": source["id"],
        "system_id": systems[0],
    }
    assert world.office.post(save_url, json=payload).status_code == 403
    saved = world.admin.post(save_url, json=payload)
    assert saved.status_code == 201, saved.text
    assert content_fingerprint(saved.json()) == expected
    assert (
        saved.json()["inspection_points"][0]["id"]
        != (source["inspection_points"][0]["id"])
    )
    proposed = world.office.post(
        f"/api/v1/projects/{world.project_id}/template-suggestions",
        json={"project_inspection_item_id": source["id"]},
    )
    assert proposed.status_code == 201, proposed.text
    suggestion = proposed.json()
    assert suggestion["status"] == "PENDING"
    assert content_fingerprint(suggestion["content"]) == expected
    approved = world.admin.post(
        f"/api/v1/template-suggestions/{suggestion['id']}:approve",
        json={
            "expected_revision_id": suggestion["current_revision_id"],
            "expected_status": "PENDING",
            "category_id": category_id,
            "system_id": systems[1],
        },
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "APPROVED"
    template_ids = [saved.json()["id"], approved.json()["template_id"]]
    changed = _patch_item_from_open_version(
        world.office,
        f"{path(world)}/{source['id']}",
        json={
            "instruction": "來源之後更正",
            "content_version": source["content_version"],
        },
    )
    assert changed.status_code == 200, changed.text
    source_is_null(changed.json())
    for identifier in template_ids:
        item = world.admin.get(f"/api/v1/templates/{identifier}")
        assert item.status_code == 200, item.text
        assert content_fingerprint(item.json()) == expected
    history = world.office.get(
        f"/api/v1/template-suggestions/{suggestion['id']}"
    )
    assert history.status_code == 200, history.text
    assert content_fingerprint(history.json()["content"]) == expected


@pytest.mark.parametrize(
    "target,expected_path",
    [
        ("point", "/inspection_points/0/id"),
        ("field", "/inspection_points/0/measurement_fields/0/id"),
    ],
)
def test_creation_rejects_client_supplied_ids_with_fields(
    world, engine, target, expected_path
):
    """IP-AC35：新項目不接受用戶端給的項次或欄位 id，且回可定位欄位。"""
    body = item_body()
    point = body["inspection_points"][0]
    if target == "point":
        point["id"] = str(uuid4())
    else:
        point["measurement_fields"][0]["id"] = str(uuid4())
    result = world.office.post(path(world), json=body)
    assert result.status_code == 422, result.text
    fields = result.json()["error"]["fields"]
    assert expected_path in {f["path"] for f in fields}
    assert counts(engine) == [0] * 7
    # 合法對照：同一請求去掉非空 id 即可建立，證明被拒的只有 id。
    point.pop("id", None)
    point["measurement_fields"][0].pop("id", None)
    ok = world.office.post(path(world), json=body)
    assert ok.status_code == 201, ok.text


@pytest.mark.parametrize(
    "field",
    [
        "sequence",
        "source_template_name",
        "applied_at",
        "is_active",
        "standard_revision",
        "reinspect",
    ],
)
def test_creation_rejects_server_owned_fields(world, engine, field):
    result = world.office.post(
        path(world), json={**item_body("不可指定來源"), field: None}
    )
    assert result.status_code == 422, result.text
    # API-R10：未宣告的鍵停在已知父欄位，不把任意鍵反射成欄位路徑。
    assert result.json()["error"]["fields"] == [
        {"path": "", "code": "field.invalid"}
    ]
    assert counts(engine) == [0] * 7


def test_template_management_alone_cannot_create(world, db_session, engine):
    """只有範本管理權（沒有專案角色）不能藉此新增專案項目。"""
    set_member_role(
        db_session,
        project_id=world.project_id,
        user_id=world.office_id,
        role=None,
    )
    office_user = db_session.get(User, world.office_id)
    office_user.can_manage_templates = True
    db_session.commit()
    result = world.office.post(path(world), json=item_body())
    assert result.status_code == 403, result.text
    assert counts(engine) == [0] * 7
