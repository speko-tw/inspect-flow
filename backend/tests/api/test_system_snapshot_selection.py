"""SHT-AC04/16：系統選單與開單快照必須選到同一個代碼。"""

import pytest

from app.models import TemplateCategory, TemplateSystem
from tests.api.test_inspection_sheets_open import (
    _base,
    _open,
)
from tests.api.test_inspection_sheets_open import (
    world as world,
)


@pytest.mark.parametrize("source", ["project_fallback", "library_duplicate"])
def test_open_snapshot_uses_the_system_option_code(world, db_session, source):
    """保留T6開單核心；只驗同名候選的選擇是否與T8選單一致。"""
    actor = world["admin_user"].id
    if source == "project_fallback":
        _open(world, system={"name": "DEMO canonical", "code": "RECENT"})
    categories = [
        TemplateCategory(
            name=f"DEMO snapshot {i}",
            created_by=actor,
            updated_by=actor,
        )
        for i in range(2)
    ]
    db_session.add_all(categories)
    db_session.flush()
    db_session.add(
        TemplateSystem(
            category_id=categories[0].id,
            name="DEMO canonical",
            code=None,
            created_by=actor,
            updated_by=actor,
        )
    )
    db_session.flush()
    if source == "library_duplicate":
        db_session.add(
            TemplateSystem(
                category_id=categories[1].id,
                name="DEMO canonical",
                code="LIBRARY",
                created_by=actor,
                updated_by=actor,
            )
        )
    db_session.commit()
    choices = world["admin"].get(_base(world) + "/inspection-systems")
    assert choices.status_code == 200, choices.text
    option = next(
        row
        for row in choices.json()["items"]
        if row["name"].casefold() == "demo canonical"
    )
    assert option["code"] == (
        "RECENT" if source == "project_fallback" else "LIBRARY"
    )
    opened, _, _ = _open(world, system={"name": " demo CANONICAL "})
    assert opened["items"][0]["sheet"]["system"] == {
        "name": option["name"],
        "code": option["code"],
    }
