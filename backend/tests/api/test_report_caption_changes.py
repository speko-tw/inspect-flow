"""RPT-R12（#1270）：變動說明要指出照片註記被改，但不誤報使用者的取捨。"""

import pytest

from tests.api.test_report_source_drift import (
    _all_selections,
    _generate,
    _save,
    _status,
    env,  # noqa: F401 - 全部項次、照片與註記都收錄的報告
)

# 匯入的 fixture 與測試參數同名，參數行才需要關閉 F811。


@pytest.mark.parametrize("after", ["改過的註記", None])
def test_corrected_photo_caption_is_named_in_the_changes(
    env,  # noqa: F811
    after,
):
    """只改照片註記也要說得出改了什麼（改寫與清空都算）。"""
    assert _generate(env).status_code == 200
    env["world"]["photo"].caption = after
    env["db"].commit()

    detail = _status(env)

    assert detail["status"] == "EXPIRED"
    assert detail["system_updated"] is False
    assert detail["changes"] == ["「合成查核項目」有 1 張照片的註記已修改。"]


def test_caption_added_after_the_preview_is_named(env):  # noqa: F811
    """產生時沒有註記、之後才補上，也算註記被改。"""
    env["world"]["photo"].caption = None
    env["db"].commit()
    assert _generate(env).status_code == 200
    env["world"]["photo"].caption = "事後補上的註記"
    env["db"].commit()

    assert _status(env)["changes"] == [
        "「合成查核項目」有 1 張照片的註記已修改。"
    ]


@pytest.mark.parametrize("collected_first", [True, False])
def test_changing_which_captions_are_collected_is_not_a_correction(
    env,  # noqa: F811
    collected_first,
):
    """取消或加回註記是使用者改挑選，沒有人改過照片註記。"""
    photo_id = env["world"]["photo"].id
    every = [
        (row["selection_type"], row["source_record_id"], True)
        for row in _all_selections(env["world"])
    ]
    without = [
        row for row in every if row[:2] != ("evidence_caption", photo_id)
    ]
    first, second = (every, without) if collected_first else (without, every)
    assert _save(env, first).status_code == 200
    assert _generate(env).status_code == 200
    assert _save(env, second).status_code == 200

    changes = _status(env)["changes"]

    assert changes
    assert not any("註記" in line for line in changes)
