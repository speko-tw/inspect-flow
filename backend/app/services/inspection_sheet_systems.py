"""SHT-R05：系統選單與開單快照共用同名候選的選擇規則。"""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import InspectionTask, ProjectInspectionItem, TemplateSystem


def system_options(
    session: Session, project_id: UUID, *, include_drafts: bool
) -> list[dict]:
    """合併範本與專案使用值；呼叫端先授權並決定草稿可見性。"""
    tasks = select(InspectionTask).where(
        InspectionTask.project_id == project_id
    )
    if not include_drafts:
        tasks = tasks.where(InspectionTask.status != "DRAFT")
    choices: dict[str, dict] = {}
    # 檢查表的預設也算已使用；以更新時間及ID穩定決定最近一筆。
    used = [
        (
            row.updated_at,
            row.id,
            row.default_system_name,
            row.default_system_code,
        )
        for row in session.scalars(
            select(ProjectInspectionItem).where(
                ProjectInspectionItem.project_id == project_id,
                ProjectInspectionItem.default_system_name.is_not(None),
            )
        )
    ] + [
        (row.created_at, row.id, row.system_name, row.system_code)
        for row in session.scalars(tasks)
    ]
    for _, _, name, code in sorted(used, key=lambda row: (row[0], row[1])):
        if name is not None:
            choices[name.strip().casefold()] = {
                "name": name.strip(),
                "code": code
                or choices.get(name.strip().casefold(), {}).get("code"),
                "source": "PROJECT",
            }
    libraries: dict[str, TemplateSystem] = {}
    for library in session.scalars(
        select(TemplateSystem).order_by(TemplateSystem.id)
    ):
        key = library.name.strip().casefold()
        current = libraries.get(key)
        # 跨分類可同名；有代碼的範本優先，不能把第二個範本當專案使用。
        if current is None or (current.code is None and library.code):
            libraries[key] = library
    for key, library in libraries.items():
        previous = choices.get(key)
        choices[key] = {
            "name": library.name.strip(),
            "code": library.code
            if library.code is not None
            else previous["code"]
            if previous
            else None,
            "source": "BOTH" if previous else "LIBRARY",
        }
    return sorted(choices.values(), key=lambda row: row["name"].casefold())
