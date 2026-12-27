"""歷史轉換與 SHT-R44 的獨立期待值，避免從待測權限目錄推導。"""

LEGACY_ROLE_CODES = {
    "專案工程師": frozenset(
        {
            "project_member.manage",
            "project.update",
            "project.read",
            "project_inspection_item.edit",
            "project_inspection_item.read",
            "project_zone.read",
            "project_zone.manage",
            "inspection_plan.read",
            "inspection_plan.create",
            "inspection_plan.manage",
            "inspection_plan.archive",
            "inspection_plan.unarchive",
            "inspection_task.read",
            "inspection_task.manage",
            "inspection_task.create",
            "inspection_task.dispatch",
            "inspection_task.assign",
            "inspection_task.delete_draft",
            "inspection_task.cancel",
            "evidence.manage",
            "evidence.read",
            "inspection_result.read",
            "inspection_result.follow_up",
            "inspection_task.correct",
        }
    ),
    "現場工程師": frozenset(
        {
            "project.read",
            "project_inspection_item.read",
            "project_zone.read",
            "inspection_plan.read",
            "inspection_task.read",
            "inspection_task.inspect",
            "inspection_task.correct",
        }
    ),
    "專案查閱人員": frozenset(
        {
            "project.read",
            "project_inspection_item.read",
            "project_zone.read",
            "inspection_plan.read",
            "inspection_task.read",
            "evidence.read",
            "inspection_result.read",
        }
    ),
}
SEED_EMAIL = "preview-private-email@example.test"
SEED_PASSWORD_HASH = "test-only-private-password-hash"

# 舊制集合必須維持原貌，才能辨認升級前的角色；改名只反映在現行期待值。
SHEET_ACTION_MINIMUM_ROLES = {
    "inspection_task.delete": "engineer",
    "inspection_task.delete_started": "manager",
    "inspection_task.void_completed": "manager",
}
RETIRED_SHEET_PERMISSION_CODES = frozenset(
    {
        "inspection_task.delete_draft",
        "inspection_plan.read",
        "inspection_plan.create",
        "inspection_plan.manage",
        "inspection_plan.archive",
        "inspection_plan.unarchive",
    }
)
