"""比對精靈實際使用的前端常數與後端預設角色，防止初始化後無法選職務。"""

import re
from pathlib import Path

import pytest

from app.services.default_permissions import _role_presets


@pytest.mark.parametrize(
    ("profile", "role_name"),
    [("field", "現場工程師"), ("external", "專案查閱人員")],
)
def test_wizard_profile_matches_default_role(profile, role_name):
    """精確核對固定角色職務；內業與系統職務另由建立者角色設定決定。"""
    source = (
        Path(__file__).resolve().parents[3]
        / "frontend/src/admin/module-permissions/ModulePermissionsPage.tsx"
    ).read_text(encoding="utf-8")
    shared = re.search(
        r"const PROJECT_READ_ROLE_CODES = \[(.*?)\]", source, re.S
    )
    profiles = re.search(
        r"const PROFILE_ROLE_CODES:.*?= \{(.*?)\n\}", source, re.S
    )
    assert shared is not None and profiles is not None
    selected = re.search(rf"\b{profile}: \[(.*?)\]", profiles.group(1), re.S)
    assert selected is not None
    # 只接受字串清單與共用讀取清單；結構改動須同步契約探針，不能靜默漏讀。
    literal = selected.group(1).replace(
        "...PROJECT_READ_ROLE_CODES", shared.group(1).rstrip().rstrip(",")
    )
    assert re.fullmatch(r"[\s,'a-z_.]+", literal)
    frontend_codes = re.findall(r"'([a-z_.]+)'", literal)
    presets = {name: codes for name, codes, _, _ in _role_presets()}
    assert len(frontend_codes) == len(set(frontend_codes))
    assert set(frontend_codes) == set(presets[role_name])
