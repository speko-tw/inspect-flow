"""PDP-R36：新外呼與無新增均須明確宣告，錯誤目錄不得靜默略過。"""

import json

import pytest

from tests.test_release_metadata import load_script


def test_outbound_declaration_added_and_none(tmp_path):
    previous, current = tmp_path / "previous", tmp_path / "current"
    (previous / "release").mkdir(parents=True)
    (current / "release").mkdir(parents=True)
    row = {
        "name": "mail.test",
        "purpose": "測試信",
        "transport": "smtp",
        "protection": "off 或 dry-run 不連線",
    }
    path = current / "release/outbound-calls.json"
    path.write_text(json.dumps([row]))
    module = load_script()
    assert module.compare_outbound_calls(previous, current) == {
        "declaration": "added",
        "new": [row],
    }
    (previous / "release/outbound-calls.json").write_text(path.read_text())
    assert module.compare_outbound_calls(previous, current) == {
        "declaration": "none",
        "new": [],
    }
    path.write_text(json.dumps([row, row]))
    with pytest.raises(module.ReleaseMetadataError, match="duplicate"):
        module.compare_outbound_calls(previous, current)
