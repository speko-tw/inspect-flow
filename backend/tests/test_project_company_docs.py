"""#922：接手者不可再從索引讀到已更正的待決事項。"""

from pathlib import Path


def test_r1_settled_gates_and_retirement_are_not_pending():
    root = Path(__file__).resolve().parents[2]
    for file, stale in [
        ("domain-model/plan.md", "ProjectCompany 公司刪除引用接點仍待決"),
        (
            "domain-model/plan.md",
            "ProjectCompany FK/revision/稽核與公司刪除引用維持待決",
        ),
        ("README.md", "ProjectCompany API 門檻依 domain-model 待決"),
        ("README.md", "讀寫／候選 API 門檻仍待負責人裁定"),
        ("admin-dashboard/spec.md", "ProjectCompany 門檻／公司刪除引用"),
    ]:
        assert stale not in (root / "docs/specs" / file).read_text()


def test_r2_closure_guard_is_not_described_as_pending_integration():
    """#1239 已合併；封存守門不得再被寫成待接或由該 PR 接上。"""
    root = Path(__file__).resolve().parents[2]
    for file in [
        "docs/specs/domain-model/spec.md",
        "docs/specs/domain-model/plan.md",
        "docs/specs/admin-dashboard/spec.md",
        "backend/app/api/v1/project_companies.py",
    ]:
        text = (root / file).read_text()
        for stale in ["PR #1239 接上", "PR #1239 整合", "已接 PR #1239"]:
            assert stale not in text, (file, stale)
