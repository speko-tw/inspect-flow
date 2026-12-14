"""公開稽核事件契約必須與後端程式一致（issue #1032）。

``release/audit-events.json`` 是部署端可依賴的公開介面，會原樣寫進
每次發版的 ``release.json``。這裡確認契約裡的每個事件、欄位與條件值
都真的存在於後端；改名或移除會讓測試失敗，提醒作者把變動寫進
Release Notes（見 docs/release.md）。
"""

import json
from pathlib import Path

from app.services import audit

ROOT = Path(__file__).resolve().parents[3]
CONTRACT = ROOT / "release/audit-events.json"
APP_DIR = ROOT / "backend/app"
# 登錄表本身不算「程式有用這個字串」，排除以免循環自證。
CATALOG_MODULE = APP_DIR / "services/audit.py"


def contract_events() -> list[dict]:
    return json.loads(CONTRACT.read_text(encoding="utf-8"))["events"]


def source_text_outside_catalog() -> str:
    return "\n".join(
        path.read_text(encoding="utf-8")
        for path in APP_DIR.rglob("*.py")
        if path != CATALOG_MODULE
    )


def test_contract_events_are_registered_in_the_audit_catalog() -> None:
    for event in contract_events():
        definition = audit._EVENT_CATALOG.get(event["event_type"])
        assert definition is not None, event["event_type"]
        assert definition.entity_type == event["entity_type"]


def test_contract_fields_exist_on_the_registered_event() -> None:
    for event in contract_events():
        registered = audit._EVENT_CATALOG[event["event_type"]].fields
        paths = event["fields"] + [c["field"] for c in event["conditions"]]
        for path in paths:
            side, _, name = path.partition(".")
            assert side in {"before", "after"}, path
            assert name in registered, f"{event['event_type']}: {path}"


def test_backend_code_uses_the_contract_strings() -> None:
    source = source_text_outside_catalog()
    for event in contract_events():
        assert f'"{event["event_type"]}"' in source, event["event_type"]
        for condition in event["conditions"]:
            assert f'"{condition["equals"]}"' in source, condition["equals"]


def test_account_expiry_is_recorded_as_the_contracted_reason() -> None:
    """帳號到期的自動停用要帶契約規定的 ``after.reason``。"""
    from app.services import user_lifecycle

    lifecycle = Path(user_lifecycle.__file__).read_text(encoding="utf-8")
    assert 'reason="account_expired"' in lifecycle
