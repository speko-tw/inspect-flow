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
