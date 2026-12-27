"""B4b：公司角色的真 HTTP 預填、覆寫、候選範圍與表單 CAS。"""

from uuid import UUID

from sqlalchemy import select

from app.models import (
    Company,
    ProjectCompany,
    Report,
    ReportCompanyRoleMapping,
)
from app.services.report_view_model import build_report_view_model
from tests.api.test_report_records import _project_member
from tests.api.test_report_sources_b3 import source_env as source_env
from tests.db.conftest import create_root_user_with_company
from tests.services.test_report_selection import _NOW


def test_company_roles_prefill_and_report_only_overrides(source_env):
    db, creator, world, _ = source_env
    actor = create_root_user_with_company(db, "DEMOPRINTCOMPANY")
    client = _project_member(db, world["project"], actor, role="engineer")
    own = db.get(Company, actor.company_id)
    assert own is not None
    own.report_name = "DEMO 承包全名"
    supervisor = Company(
        name="DEMO 監造簡稱",
        report_name="DEMO 監造全名",
        created_by=actor.id,
        updated_by=actor.id,
    )
    db.add(supervisor)
    db.flush()
    db.add(
        ProjectCompany(
            project_id=world["project"].id,
            role_key="supervisor",
            company_id=supervisor.id,
            created_by=actor.id,
            updated_by=actor.id,
        )
    )
    db.commit()
    url = f"/api/v1/projects/{world['project'].id}/reports"
    created = client.post(
        url,
        json={
            "task_ids": [str(world["task"].id)],
            "template_version_id": str(world["report"].template_version_id),
        },
    )
    assert created.status_code == 201, created.text
    base = url + "/" + created.json()["id"]
    detail = client.get(base).json()
    roles = {row["role_key"]: row for row in detail["company_roles"]}
    assert roles["contractor"]["company_id"] == str(own.id)
    assert roles["contractor"]["name"] == own.report_name
    assert roles["supervisor"]["name"] == supervisor.report_name
    revision = detail["form_revision"]
    body = {
        "expected_form_revision": revision,
        "company_roles": [
            {
                "role_key": "contractor",
                "company_id": str(own.id),
                "field_overrides": {
                    "name": "DEMO 本報告承包",
                    "phone": "DEMO",
                },
            },
            {
                "role_key": "supervisor",
                "company_id": str(supervisor.id),
                "field_overrides": {"name": None},
            },
        ],
    }
    saved = client.patch(base + "/form", json=body)
    assert saved.status_code == 200, saved.text
    assert saved.json()["form_revision"] == revision + 1
    body["expected_form_revision"] = revision + 1
    repeated = client.patch(base + "/form", json=body)
    assert repeated.json()["form_revision"] == revision + 1
    detail = client.get(base).json()
    assert detail["company_roles"][0]["name"] == "DEMO 本報告承包"
    assert detail["company_roles"][1]["name"] is None
    db.refresh(own)
    assert own.report_name == "DEMO 承包全名" and own.phone is None
    report_id = UUID(created.json()["id"])
    model = build_report_view_model(
        db, report_id, generated_by=actor.id, generated_at=_NOW
    )
    assert model["company_roles"][0]["phone"] == "DEMO"
    assert "field_overrides" not in model["company_roles"][0]
    old_hash = model["source_revision_hash"]
    supervisor.address = "DEMO 當下地址已修改"
    db.flush()
    assert (
        build_report_view_model(
            db, report_id, generated_by=actor.id, generated_at=_NOW
        )["source_revision_hash"]
        != old_hash
    )


def test_company_roles_candidate_scope_and_empty_full_name(source_env):
    db, creator, world, _ = source_env
    actor = create_root_user_with_company(db, "DEMOPRINTSCOPE")
    outsider = Company(
        name="DEMO 不可選公司", created_by=actor.id, updated_by=actor.id
    )
    db.add(outsider)
    client = _project_member(db, world["project"], actor, role="engineer")
    created = client.post(
        f"/api/v1/projects/{world['project'].id}/reports",
        json={
            "task_ids": [str(world["task"].id)],
            "template_version_id": str(world["report"].template_version_id),
        },
    )
    assert created.status_code == 201, created.text
    report = db.get(Report, UUID(created.json()["id"]))
    assert report is not None
    base = f"/api/v1/projects/{report.project_id}/reports/{report.id}"
    detail = client.get(base).json()
    assert detail["company_roles"][0]["name"] is None
    denied = client.patch(
        base + "/form",
        json={
            "expected_form_revision": detail["form_revision"],
            "company_roles": [
                {"role_key": "contractor", "company_id": str(outsider.id)}
            ],
        },
    )
    assert denied.status_code == 422, denied.text
    assert (
        denied.json()["error"]["fields"][0]["path"]
        == "/company_roles/0/company_id"
    )
    assert (
        db.scalar(
            select(ReportCompanyRoleMapping.company_id).where(
                ReportCompanyRoleMapping.report_id == report.id,
                ReportCompanyRoleMapping.role_key == "contractor",
            )
        )
        == actor.company_id
    )
    assert db.get(Report, report.id).form_revision == detail["form_revision"]
