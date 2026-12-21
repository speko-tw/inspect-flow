"""#1082：範本完整讀取與套用／提議以真實合法請求驗證。"""

import pytest

from tests.api.test_project_template_application import _create_templates


@pytest.mark.parametrize(
    ("who", "can_read", "can_apply"),
    [
        ("viewer", True, False),
        ("inspector", True, False),
        ("engineer", True, True),
        ("manager", True, True),
        ("admin", True, True),
        ("template_mgr", True, False),
        ("stranger", False, False),
        ("people_mgr", False, False),
        ("all_projects_mgr", False, False),
        ("template_and_viewer", True, False),
    ],
)
def test_template_read_apply_and_suggest(perm_world, who, can_read, can_apply):
    admin = perm_world.client("admin")
    system_id, template_ids = _create_templates(admin)
    categories = admin.get("/api/v1/template-categories").json()["items"]
    category_id = categories[0]["id"]
    client = perm_world.client(who)
    for path in (
        "/template-categories",
        f"/template-categories/{category_id}/systems",
        f"/template-systems/{system_id}/templates",
        "/templates",
        f"/templates/{template_ids[0]}",
    ):
        response = client.get(f"/api/v1{path}")
        assert response.status_code == (200 if can_read else 403), path
    project = f"/api/v1/projects/{perm_world.project.id}"
    applied = client.post(
        f"{project}/inspection-items:apply-template",
        json={"template_id": template_ids[0]},
    )
    assert applied.status_code == (201 if can_apply else 403), applied.text
    if can_apply:
        item_id = applied.json()[0]["id"]
    else:
        # 以確實存在的來源項目證明拒絕來自權限，而不是 404／422。
        source = admin.post(
            f"{project}/inspection-items:apply-template",
            json={"template_id": template_ids[0]},
        )
        assert source.status_code == 201, source.text
        item_id = source.json()[0]["id"]
    suggestion = client.post(
        f"{project}/template-suggestions",
        json={"project_inspection_item_id": item_id},
    )
    assert suggestion.status_code == (201 if can_apply else 403)
