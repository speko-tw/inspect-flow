"""SHT-AC74：改善照片冪等不能跨缺失共用。"""

from uuid import uuid4

from app.services.evidence import _request_fingerprint


def test_photo_fingerprint_includes_deficiency():
    """相同影像與結果的不同缺失，仍必須是不同上傳請求。"""
    common = {
        "sha256": "0" * 64,
        "item_id": uuid4(),
        "is_overview": False,
        "point_ids": [],
        "caption": None,
        "captured_at": None,
        "field_edit": None,
        "layer": {},
        "capture_source": "camera",
        "follow_up_result_id": uuid4(),
    }
    first = uuid4()
    expected = _request_fingerprint(**common, deficiency_id=first)
    assert _request_fingerprint(**common, deficiency_id=first) == expected
    assert _request_fingerprint(**common, deficiency_id=uuid4()) != expected
    assert _request_fingerprint(**common) != expected
