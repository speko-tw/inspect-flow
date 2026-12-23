"""SUP-AC24～AC27、SUP-AC26：載入、驗證、降級與日誌。"""

import logging
import os
from pathlib import Path

import pytest

from app.deployment_config import (
    ENV_VAR,
    LoadedDeployment,
    evaluate_deployment_config,
    load_deployment_config,
)
from app.main import create_app
from tests.deployment_config.support import (
    copy_fixture,
    png_bytes,
    write_config,
)

SENTINEL = "SENTINEL-不可出現在日誌"
CONTACT = '[[support.contacts]]\ntitle = "窗口"\nemail = "a@example.test"\n'


def evaluate(tmp_path: Path, text: str | bytes) -> LoadedDeployment:
    return evaluate_deployment_config(write_config(tmp_path, text))


def issue_paths(loaded: LoadedDeployment, level: str) -> list[str]:
    return [i.path for i in loaded.issues if i.level == level]


def test_sup_ac24_unset_env_is_generic_mode_with_info_log(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.delenv(ENV_VAR, raising=False)

    with caplog.at_level(logging.INFO, logger="app.deployment_config"):
        loaded = load_deployment_config()

    assert not loaded.applied and loaded.issues == ()
    assert loaded.profile.support.contacts == []
    infos = [r for r in caplog.records if r.levelno == logging.INFO]
    assert len(infos) == 1 and ENV_VAR in infos[0].getMessage()


@pytest.mark.parametrize("name", ["empty", "minimal", "full"])
def test_fixed_fixtures_load_without_errors(tmp_path: Path, name: str) -> None:
    loaded = evaluate_deployment_config(copy_fixture(name, tmp_path))

    assert loaded.applied and loaded.errors == ()


def test_sup_ac24_bom_file_is_read(tmp_path: Path) -> None:
    text = '﻿schema_version = 1\n[identity]\ndisplay_name = "示範公司"\n'

    loaded = evaluate(tmp_path, text.encode("utf-8"))

    assert loaded.config.identity.display_name == "示範公司"
    assert loaded.errors == ()


def test_sup_ac24_behavior_and_secret_keys_are_ignored_with_warning(
    tmp_path: Path,
) -> None:
    loaded = evaluate(
        tmp_path,
        "schema_version = 1\n"
        'feature_flags = { x = "on" }\n'
        '[identity]\ndisplay_name = "示範公司"\npassword = "x"\n'
        '[support]\napi_token = "x"\n',
    )

    assert loaded.errors == ()
    assert set(issue_paths(loaded, "warning")) == {
        "feature_flags",
        "identity.password",
        "support.api_token",
    }
    assert loaded.config.identity.display_name == "示範公司"
    # 郵件旗標的鍵名含 password，只檢查設定檔裡被忽略的欄位名。
    assert '"password"' not in loaded.profile.model_dump_json()


def test_unknown_field_gets_spelling_and_case_hints(tmp_path: Path) -> None:
    loaded = evaluate(
        tmp_path,
        "schema_version = 1\n"
        "[[support.contact]]\n"
        'title = "窗口"\n'
        '[identity]\nDisplay_Name = "x"\n',
    )

    hints = {i.path: i.hint for i in loaded.warnings}
    assert "`support.contacts`" in (hints["support.contact"] or "")
    assert "小寫" in (hints["identity.Display_Name"] or "")


@pytest.mark.parametrize(
    "text, reason",
    [
        ("", "缺少"),
        ('schema_version = "1"\n', "整數"),
        ("schema_version = true\n", "整數"),
        ("schema_version = 2\n", "不支援"),
        ("schema_version = 0\n", "不支援"),
        ("[identity\n", "TOML"),
    ],
)
def test_sup_ac26_whole_file_invalid_falls_back_to_generic(
    tmp_path: Path, text: str, reason: str
) -> None:
    loaded = evaluate(tmp_path, text)

    assert not loaded.applied
    assert [i.reason for i in loaded.errors if reason in i.reason]
    assert loaded.profile.support.contacts == []
    assert loaded.profile.identity.display_name is None


def test_sup_ac26_missing_file_and_non_utf8_fall_back(
    tmp_path: Path,
) -> None:
    missing = evaluate_deployment_config(tmp_path / "nope.toml")
    bad = evaluate(tmp_path, b"\xff\xfe\x00")

    assert not missing.applied and len(missing.errors) == 1
    assert not bad.applied and "UTF-8" in bad.errors[0].reason


@pytest.mark.skipif(os.geteuid() == 0, reason="root 不受檔案權限限制")
def test_sup_ac26_permission_denied_is_explained(tmp_path: Path) -> None:
    path = write_config(tmp_path, "schema_version = 1\n")
    path.chmod(0o000)
    try:
        loaded = evaluate_deployment_config(path)
    finally:
        path.chmod(0o644)

    assert not loaded.applied
    assert "權限不足" in loaded.errors[0].reason
    assert "644" in (loaded.errors[0].hint or "")


def test_sup_ac26_bad_field_drops_only_that_field(tmp_path: Path) -> None:
    loaded = evaluate(
        tmp_path,
        "schema_version = 1\n"
        f'[identity]\ndisplay_name = "{"長" * 41}"\n'
        'environment_label = "試用環境"\n'
        "[branding]\nlogo_alt = 5\n",
    )

    assert loaded.applied
    assert loaded.config.identity.display_name is None
    assert loaded.config.identity.environment_label == "試用環境"
    assert issue_paths(loaded, "error") == [
        "identity.display_name",
        "branding.logo_alt",
    ]
    assert loaded.skipped == 2


def test_sup_ac26_bad_contact_drops_only_that_contact(
    tmp_path: Path,
) -> None:
    loaded = evaluate(
        tmp_path,
        "schema_version = 1\n"
        f"{CONTACT}"
        '[[support.contacts]]\ntitle = "壞掉"\nphone = 123\n'
        f"{CONTACT}",
    )

    assert [c.title for c in loaded.config.contacts] == ["窗口", "窗口"]
    assert issue_paths(loaded, "error") == ["support.contacts[1].phone"]
    assert loaded.skipped == 1


def test_contacts_cap_at_ten_and_misshaped_contacts(tmp_path: Path) -> None:
    capped = evaluate(tmp_path, "schema_version = 1\n" + CONTACT * 11)
    wrong = evaluate(
        tmp_path, 'schema_version = 1\n[support.contacts]\ntitle = "x"\n'
    )
    scalar = evaluate(tmp_path, 'schema_version = 1\nidentity = "x"\n')

    assert len(capped.config.contacts) == 10
    assert issue_paths(capped, "error") == ["support.contacts[10]"]
    assert wrong.config.contacts == () and wrong.errors
    assert scalar.errors[0].path == "identity"


@pytest.mark.parametrize(
    "section, key, value",
    [
        ("identity", "display_name", "x" * 40),
        ("identity", "environment_label", "x" * 20),
        ("identity", "site_code", "DEMO-01_a.b"),
        ("branding", "logo_alt", "x" * 80),
    ],
)
def test_sup_ac25_valid_identity_and_branding_values(
    tmp_path: Path, section: str, key: str, value: str
) -> None:
    loaded = evaluate(
        tmp_path, f'schema_version = 1\n[{section}]\n{key} = "{value}"\n'
    )

    assert loaded.errors == ()
    assert getattr(getattr(loaded.config, section), key) == value


@pytest.mark.parametrize(
    "section, key, value",
    [
        ("identity", "display_name", "x" * 41),
        ("identity", "display_name", "a\\nb"),
        ("identity", "display_name", "a\\u0007b"),
        ("identity", "environment_label", "x" * 21),
        ("identity", "site_code", "x" * 33),
        ("identity", "site_code", "DEMO 01"),
        ("identity", "site_code", "示範"),
        ("branding", "logo", "../logo.png"[:0] + "a/b.png"),
        ("branding", "logo", "x" * 65),
        ("branding", "logo_alt", "x" * 81),
    ],
)
def test_sup_ac25_invalid_identity_and_branding_values(
    tmp_path: Path, section: str, key: str, value: str
) -> None:
    loaded = evaluate(
        tmp_path, f'schema_version = 1\n[{section}]\n{key} = "{value}"\n'
    )

    assert issue_paths(loaded, "error") == [f"{section}.{key}"]


CONTACT_LIMITS = {
    "title": 40,
    "name": 40,
    "scope": 80,
    "phone": 30,
    "hours": 80,
    "note": 200,
}


@pytest.mark.parametrize("field, limit", CONTACT_LIMITS.items())
def test_sup_ac25_contact_text_limits(
    tmp_path: Path, field: str, limit: int
) -> None:
    base = 'title = "窗口"\nphone = "0"\n'

    def load(length: int) -> LoadedDeployment:
        body = (
            base.replace(f"{field} =", "#") + f'{field} = "{"x" * length}"\n'
        )
        return evaluate(
            tmp_path, f"schema_version = 1\n[[support.contacts]]\n{body}"
        )

    assert load(limit).errors == ()
    assert issue_paths(load(limit + 1), "error") == [
        f"support.contacts[0].{field}"
    ]


@pytest.mark.parametrize(
    "line, ok",
    [
        ('tel = "+886200000000,101"', True),
        ('tel = "0912 345"', False),
        ('tel = "tel:123"', False),
        ('tel = "' + "1" * 25 + '"', False),
        ('email = "it-admin@example.test"', True),
        ('email = "no-at-sign"', False),
        ('email = "a@b"', False),
        ('email = "a b@example.test"', False),
        ('email = "a@example.test, b@example.test"', False),
    ],
)
def test_sup_ac25_tel_and_email_rules(
    tmp_path: Path, line: str, ok: bool
) -> None:
    extra = 'phone = "0"\n' if line.startswith("tel") else ""
    loaded = evaluate(
        tmp_path,
        f'schema_version = 1\n[[support.contacts]]\ntitle = "窗口"\n'
        f"{extra}{line}\n",
    )

    assert (loaded.errors == ()) is ok


@pytest.mark.parametrize(
    "body, path",
    [
        ('title = "窗口"\n', "support.contacts[0]"),
        ('title = "窗口"\nname = "x"\n', "support.contacts[0]"),
        ('phone = "0"\n', "support.contacts[0].title"),
        ('title = "  "\nphone = "0"\n', "support.contacts[0]"),
    ],
)
def test_sup_ac25_contact_needs_title_and_phone_or_email(
    tmp_path: Path, body: str, path: str
) -> None:
    loaded = evaluate(
        tmp_path, f"schema_version = 1\n[[support.contacts]]\n{body}"
    )

    assert issue_paths(loaded, "error") == [path]
    assert loaded.config.contacts == ()


def test_sup_ac25_blank_optional_value_means_omitted(tmp_path: Path) -> None:
    loaded = evaluate(
        tmp_path,
        'schema_version = 1\n[identity]\nenvironment_label = "  "\n',
    )

    assert loaded.errors == ()
    assert loaded.config.identity.environment_label is None


def test_sup_ac25_startup_and_loader_agree_on_the_same_input(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = write_config(
        tmp_path,
        "schema_version = 1\n[identity]\ndisplay_name = 3\n" + CONTACT,
    )
    monkeypatch.setenv(ENV_VAR, str(path))

    started = load_deployment_config()
    checked = evaluate_deployment_config(path)

    assert started == checked


def test_sup_ac26_logs_have_paths_and_reasons_but_never_values(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    path = write_config(
        tmp_path,
        "schema_version = 1\n"
        f'[identity]\ndisplay_name = "{SENTINEL}\\nX"\n'
        f'site_code = "{SENTINEL}"\n'
        f'surprise_{SENTINEL.split("-")[0]} = "{SENTINEL}"\n'
        "[[support.contacts]]\n"
        f'title = "{SENTINEL}"\nphone = 5\nemail = "{SENTINEL}"\n',
    )
    monkeypatch.setenv(ENV_VAR, str(path))

    with caplog.at_level(logging.INFO, logger="app.deployment_config"):
        load_deployment_config()

    assert SENTINEL not in caplog.text
    assert "identity.display_name" in caplog.text
    assert "support.contacts[0].phone" in caplog.text
    assert "support.contacts[0].email" in caplog.text


def test_sup_ac26_toml_error_log_has_no_file_fragment(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    path = write_config(tmp_path, f"schema_version = 1\ntitle = {SENTINEL}\n")
    monkeypatch.setenv(ENV_VAR, str(path))

    with caplog.at_level(logging.INFO, logger="app.deployment_config"):
        loaded = load_deployment_config()

    assert not loaded.applied
    assert SENTINEL not in caplog.text
    assert "第 2 行" in caplog.text


def test_sup_ac26_info_summary_counts_loaded_and_skipped(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    path = write_config(
        tmp_path,
        "schema_version = 1\n"
        + CONTACT.replace("窗口", "CONTACT-TITLE")
        + '[[support.contacts]]\ntitle = "壞掉"\n',
    )
    monkeypatch.setenv(ENV_VAR, str(path))

    with caplog.at_level(logging.INFO, logger="app.deployment_config"):
        load_deployment_config()

    messages = [r.getMessage() for r in caplog.records]
    assert "部署設定檔已載入（schema 1，1 位窗口，略過 1）" in messages
    assert "CONTACT-TITLE" not in " ".join(messages)


def test_sup_ac26_broken_config_never_blocks_startup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = write_config(tmp_path, "this is = = not toml")
    monkeypatch.setenv(ENV_VAR, str(path))

    app = create_app()

    assert app.state.deployment.applied is False


def test_sup_ac27_missing_pieces_use_generic_defaults(
    tmp_path: Path,
) -> None:
    only_name = evaluate(
        tmp_path,
        'schema_version = 1\n[identity]\ndisplay_name = "示範公司"\n',
    )
    only_contact = evaluate(tmp_path, "schema_version = 1\n" + CONTACT)
    generic = evaluate(tmp_path, "schema_version = 1\n")

    assert only_name.profile.identity.environment_label is None
    assert only_name.profile.support.contacts == []
    assert only_name.profile.branding.logo is None
    assert only_contact.profile.identity.display_name is None
    assert generic.profile == evaluate_deployment_config(None).profile


def test_png_helper_produces_decodable_image() -> None:
    assert png_bytes().startswith(b"\x89PNG")


@pytest.mark.skipif(os.geteuid() == 0, reason="root 不受檔案權限限制")
def test_sup_ac24_read_only_config_directory_loads_fine(
    tmp_path: Path,
) -> None:
    """設定目錄以唯讀掛載（compose 的 `:ro`）；載入只讀不寫。"""
    write_config(tmp_path, "schema_version = 1\n" + CONTACT)
    (tmp_path / "logo.png").write_bytes(png_bytes())
    tmp_path.chmod(0o555)
    try:
        loaded = evaluate_deployment_config(tmp_path / "inspectflow.toml")
    finally:
        tmp_path.chmod(0o755)

    assert loaded.applied and loaded.errors == ()


def test_skipped_count_covers_ignored_sections_and_misshaped_contacts(
    tmp_path: Path,
) -> None:
    """「略過 0」是健康指標，整區段被忽略與窗口形狀錯誤也要算進來。"""
    section = evaluate(tmp_path, 'schema_version = 1\nidentity = "x"\n')
    shape = evaluate(
        tmp_path, 'schema_version = 1\n[support.contacts]\ntitle = "x"\n'
    )

    assert section.skipped == 1
    assert shape.skipped == 1


def test_skipped_count_is_one_per_contact_not_per_error(
    tmp_path: Path,
) -> None:
    loaded = evaluate(
        tmp_path,
        'schema_version = 1\n[[support.contacts]]\ntitle = "窗口"\n'
        'phone = 1\nemail = "bad"\n',
    )

    assert len(loaded.errors) == 2
    assert loaded.skipped == 1


def test_contact_limit_counts_valid_contacts_only(tmp_path: Path) -> None:
    bad = '[[support.contacts]]\ntitle = "壞掉"\n'
    exact = evaluate(tmp_path, "schema_version = 1\n" + bad + CONTACT * 10)
    over = evaluate(tmp_path, "schema_version = 1\n" + bad + CONTACT * 11)

    assert len(exact.config.contacts) == 10
    assert issue_paths(exact, "error") == ["support.contacts[0]"]
    assert len(over.config.contacts) == 10
    assert issue_paths(over, "error") == [
        "support.contacts[0]",
        "support.contacts[11]",
    ]
