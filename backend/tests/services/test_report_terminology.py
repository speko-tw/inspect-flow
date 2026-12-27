"""REL1：新報告用語更新，使用者樣板標記維持相容。"""

import re
from io import BytesIO

import pytest
from docx import Document

from app.services.report_docx_template import build_mvp_template
from app.services.report_template_example import build_example_template
from app.services.report_templates import BLOCK_FIELDS, FIELD_CATALOG

_OLD = re.compile("任務|查核項目|查核項次|項次|查核計畫|分區")


@pytest.mark.parametrize(
    "builder", [build_mvp_template, build_example_template]
)
def test_new_template_labels_keep_existing_markers(builder):
    document = Document(BytesIO(builder()))
    text = "\n".join(
        node.text or ""
        for node in document.element.iter()
        if node.tag.endswith("}t")
    )
    for marker in ("{{#項次}}", "{{/項次}}", "{{項次名稱}}"):
        assert marker in text
    visible = re.sub(r"\{\{[^{}]+\}\}", "", text)
    assert not _OLD.search(visible), visible
    assert "序號" in visible


def test_field_catalog_describes_new_terms_without_renaming_markers():
    assert FIELD_CATALOG["任務名稱"][1] == "inspection_item.task_name"
    assert FIELD_CATALOG["項次名稱"][1] == "inspection_result.title"
    assert BLOCK_FIELDS["項次名稱"] == "項次"
    for name, (section, _, _, repeat, empty) in FIELD_CATALOG.items():
        for description in (section, repeat, empty):
            assert not _OLD.search(description), (name, description)
