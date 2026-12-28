"""T12 的固定角色測試資料；不再依賴已撤回的計畫權限代碼。"""

from sqlalchemy.orm import Session

from app.models import ProjectInspectionItem, ProjectInspectionPoint
from tests.api.permission_world import build_permission_world
from tests.fixed_roles import set_member_role


def checklist_world(db: Session, make_client) -> dict:
    """保留既有啟停及刪除案例的身分邊界，使用現行角色建立專案。"""
    world = build_permission_world(db, make_client)
    admin = world.users["admin"]
    set_member_role(
        db,
        project_id=world.project.id,
        user_id=world.users["engineer"].id,
        role=None,
    )
    items = []
    for sequence, title, instruction in (
        (1, "表面檢查", "確認表面狀況"),
        (2, "鋼筋檢查", "確認鋼筋間距"),
    ):
        item = ProjectInspectionItem(
            project_id=world.project.id,
            sequence=sequence,
            title=title,
            instruction=instruction,
            source_template_name="示範範本",
            applied_at=admin.created_at,
            created_by=admin.id,
            updated_by=admin.id,
        )
        db.add(item)
        db.flush()
        db.add(
            ProjectInspectionPoint(
                project_inspection_item_id=item.id,
                sequence=1,
                title="檢查點",
                instruction="確認項目狀況",
                created_by=admin.id,
                updated_by=admin.id,
            )
        )
        items.append(item)
    db.commit()
    return {
        "admin": world.client("admin"),
        "field": world.client("inspector"),
        "plain": world.client("engineer"),
        "outsider": world.client("stranger"),
        "admin_user": admin,
        "field_user": world.users["inspector"],
        "plain_user": world.users["engineer"],
        "project": world.project,
        "item": items[0],
        "item_two": items[1],
    }
