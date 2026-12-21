"""SUP-AC28：公開的使用單位 profile 端點。"""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.auth.sessions import SESSION_COOKIE_NAME
from app.deployment_config import ENV_VAR
from app.main import create_app
from tests.deployment_config.support import copy_fixture, write_config

PATH = "/api/v1/deployment/profile"
TOP_KEYS = {"identity", "branding", "support", "auth"}
CONTACT_KEYS = {
    "title",
    "name",
    "scope",
    "phone",
    "tel",
    "email",
    "hours",
    "note",
}


def client_for(
    monkeypatch: pytest.MonkeyPatch, config: Path | None
) -> TestClient:
    if config is None:
        monkeypatch.delenv(ENV_VAR, raising=False)
    else:
        monkeypatch.setenv(ENV_VAR, str(config))
    return TestClient(create_app(), base_url="https://testserver")


def test_sup_ac28_full_profile_has_exactly_the_whitelisted_keys(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = client_for(monkeypatch, copy_fixture("full", tmp_path))

    response = client.get(PATH)

    assert response.status_code == 200
    body = response.json()
    assert set(body) == TOP_KEYS
    assert set(body["identity"]) == {"display_name", "environment_label"}
    assert set(body["branding"]) == {"logo"}
    assert set(body["support"]) == {"contacts"}
    # SUP-R33：郵件模式 off（預設）時不提供自助入口、沒有不真寄提示。
    assert body["auth"] == {
        "password_reset_enabled": False,
        "mail_simulated": False,
        "mail_delivery_notice": None,
    }
    assert body["identity"] == {
        "display_name": "示範公司",
        "environment_label": "試用環境",
    }
    assert len(body["support"]["contacts"]) == 2
    assert all(set(c) == CONTACT_KEYS for c in body["support"]["contacts"])
    assert "site_code" not in response.text
    assert "DEMO-01" not in response.text
    assert "schema_version" not in response.text


def test_sup_ac28_minimal_profile_nulls_fill_the_omitted_fields(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = client_for(monkeypatch, copy_fixture("minimal", tmp_path))

    body = client.get(PATH).json()

    assert body["identity"] == {
        "display_name": "示範公司",
        "environment_label": None,
    }
    assert body["branding"] == {"logo": None}
    contact = body["support"]["contacts"][0]
    assert set(contact) == CONTACT_KEYS
    assert contact["email"] == "it-admin@example.test"
    assert contact["phone"] is None


@pytest.mark.parametrize("fixture", [None, "empty"])
def test_sup_ac28_generic_mode_is_200_with_empty_data(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, fixture: str | None
) -> None:
    config = copy_fixture(fixture, tmp_path) if fixture else None
    client = client_for(monkeypatch, config)

    response = client.get(PATH)

    assert response.status_code == 200
    assert response.json() == {
        "identity": {"display_name": None, "environment_label": None},
        "branding": {"logo": None},
        "support": {"contacts": []},
        "auth": {
            "password_reset_enabled": False,
            "mail_simulated": False,
            "mail_delivery_notice": None,
        },
    }


def test_sup_ac28_needs_no_login_and_never_reads_the_session_cookie(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = client_for(monkeypatch, copy_fixture("full", tmp_path))
    anonymous = client.get(PATH)

    with_cookie = client.get(
        PATH, headers={"Cookie": f"{SESSION_COOKIE_NAME}=not-a-real-session"}
    )

    assert with_cookie.status_code == 200
    assert with_cookie.json() == anonymous.json()
    for response in (anonymous, with_cookie):
        assert "set-cookie" not in response.headers
        assert "cookie" not in response.headers.get("vary", "").lower()


def test_sup_ac28_cache_control_is_no_cache_not_no_store(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = client_for(monkeypatch, copy_fixture("full", tmp_path))

    assert client.get(PATH).headers["cache-control"] == "no-cache"


def test_sup_ac28_restart_applies_an_edited_file_but_not_before(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = write_config(
        tmp_path,
        'schema_version = 1\n[identity]\ndisplay_name = "第一版"\n',
    )
    client = client_for(monkeypatch, path)
    write_config(
        tmp_path,
        'schema_version = 1\n[identity]\ndisplay_name = "第二版"\n',
    )

    before_restart = client.get(PATH).json()["identity"]["display_name"]
    restarted = client_for(monkeypatch, path)
    after_restart = restarted.get(PATH).json()["identity"]["display_name"]

    assert (before_restart, after_restart) == ("第一版", "第二版")


def test_sup_ac28_works_when_deployed_under_a_base_path(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("INSPECTFLOW_BASE_PATH", "/inspectflow")
    client = client_for(monkeypatch, copy_fixture("minimal", tmp_path))

    response = client.get(PATH)

    assert response.status_code == 200
    assert response.json()["identity"]["display_name"] == "示範公司"


def test_sup_ac28_non_public_config_fields_never_reach_the_response(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """設定模型多出一個非公開欄位時，公開回應的鍵集合不變。"""
    from app.deployment_config.loader import build_public_profile
    from app.deployment_config.models import DeploymentConfig, Identity

    class Extended(Identity):
        internal_note: str | None = None

    client = client_for(monkeypatch, copy_fixture("full", tmp_path))
    base = client.app.state.deployment  # type: ignore[attr-defined]
    config = DeploymentConfig(
        identity=Extended(display_name="示範公司", internal_note="INTERNAL"),
        contacts=base.config.contacts,
    )
    client.app.state.deployment = type(base)(  # type: ignore[attr-defined]
        config=config,
        profile=build_public_profile(config),
        source=base.source,
        applied=True,
    )

    response = client.get(PATH)

    assert "INTERNAL" not in response.text
    assert "internal_note" not in response.text
    assert set(response.json()["identity"]) == {
        "display_name",
        "environment_label",
    }


@pytest.mark.parametrize(
    ("mode", "enabled", "notice_with_label"),
    [
        ("off", False, None),
        ("dry-run", True, "此環境不會寄出實際郵件"),
        ("on", True, None),
    ],
)
def test_sup_r33_auth_flags_follow_mail_mode(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    mode: str,
    enabled: bool,
    notice_with_label: str | None,
) -> None:
    """auth 旗標只由郵件模式衍生，不洩漏 SMTP 或原始模式。"""
    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", mode)
    monkeypatch.setenv(
        "INSPECTFLOW_PUBLIC_BASE_URL", "https://inspect.example.test"
    )
    monkeypatch.setenv("INSPECTFLOW_SMTP_HOST", "smtp.example.test")
    monkeypatch.setenv("INSPECTFLOW_SMTP_FROM_ADDRESS", "no@example.test")
    client = client_for(monkeypatch, copy_fixture("full", tmp_path))

    body = client.get(PATH).json()

    assert body["auth"] == {
        "password_reset_enabled": enabled,
        "mail_simulated": mode == "dry-run",
        "mail_delivery_notice": notice_with_label,
    }
    assert "smtp" not in client.get(PATH).text.lower()
    # 通用模式沒有環境標籤時，dry-run 也不顯示提示。
    generic = client_for(monkeypatch, None).get(PATH).json()
    assert generic["auth"]["mail_delivery_notice"] is None
    assert generic["auth"]["password_reset_enabled"] is enabled
    # 沒有環境標籤時仍要讓前端知道是模擬，設定頁才能一進頁就說明。
    assert generic["auth"]["mail_simulated"] is (mode == "dry-run")
