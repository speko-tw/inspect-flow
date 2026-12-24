"""DOM-R84：下一版專案公司 schema 與空表筆數宣告。"""

from tests.test_release_metadata import ROOT, load_script


def test_project_company_tables_have_explicit_zero_counts(monkeypatch):
    """以 0.7.6 為基線試算 0.7.7，驗兩張專案公司新空表與 schema。"""
    module = load_script()
    current = module.resolve_commit("HEAD")
    export_tree = module.export_tree

    def export_next_release(commit, destination):
        export_tree(commit, destination)
        if commit == current:
            (destination / "VERSION").write_text("0.7.7\n")

    monkeypatch.setattr(module, "export_tree", export_next_release)
    result = module.build_metadata(
        previous_tag="v0.7.6",
        current_ref=current,
        image_name=module.DEFAULT_IMAGE_NAME,
        image_tag=None,
        image_digest=None,
    )
    module.validate(
        result, module.load_json(ROOT / "release/release.schema.json")
    )
    assert result["version"] == "0.7.7"
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    config = Config(str(ROOT / "backend/alembic.ini"))
    config.set_main_option("script_location", str(ROOT / "backend/alembic"))
    assert result["alembic"]["head"] == (
        ScriptDirectory.from_config(config).get_current_head()
    )
    new_tables = {
        row["name"]: row["expected_rows"] for row in result["tables"]["new"]
    }
    # 同一版若有其他 PR 新增資料表，不應連動讓本測試失敗。
    assert new_tables.get("project_companies") == 0
    assert new_tables.get("project_company_sets") == 0
