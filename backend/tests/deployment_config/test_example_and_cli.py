"""SUP-AC32、SUP-AC33：部署前檢查指令與範例檔。"""

import os
import re
import shutil
import subprocess
import sys
import tomllib
from pathlib import Path

import pytest

from app.cli.validate_deployment_config import main
from app.deployment_config import ENV_VAR, evaluate_deployment_config
from tests.deployment_config.support import (
    CONFIG_NAME,
    png_bytes,
    write_config,
)

EXAMPLE = (
    Path(__file__).resolve().parents[3]
    / "deploy"
    / ("inspectflow.toml.example")
)
GOOD = (
    "schema_version = 1\n"
    '[identity]\ndisplay_name = "示範公司"\n'
    '[branding]\nlogo = "logo.png"\n'
    '[[support.contacts]]\ntitle = "窗口"\nphone = "0"\n'
)


def run(
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
    directory: Path | None,
    *args: str,
) -> tuple[int, str]:
    if directory is None:
        monkeypatch.delenv(ENV_VAR, raising=False)
    else:
        monkeypatch.setenv(ENV_VAR, str(directory / CONFIG_NAME))
    code = main(list(args))
    return code, capsys.readouterr().out


def good_dir(tmp_path: Path, text: str = GOOD) -> Path:
    write_config(tmp_path, text)
    (tmp_path / "logo.png").write_bytes(png_bytes())
    return tmp_path


def test_sup_ac33_example_file_loads_with_no_errors_or_warnings(
    tmp_path: Path,
) -> None:
    shutil.copy(EXAMPLE, tmp_path / CONFIG_NAME)
    (tmp_path / "logo.png").write_bytes(png_bytes())

    loaded = evaluate_deployment_config(tmp_path / CONFIG_NAME)

    assert loaded.applied
    assert loaded.issues == ()
    assert len(loaded.config.contacts) == 2


def test_sup_ac33_example_file_only_has_demonstration_data() -> None:
    text = EXAMPLE.read_text(encoding="utf-8")
    data = tomllib.loads(text)

    domains = re.findall(r"@([A-Za-z0-9.-]+)", text)
    assert domains and all(d.endswith("example.test") for d in domains)
    assert not re.search(r"https?://", text)
    for contact in data["support"]["contacts"]:
        # 電話只用 0000 的示範格式，只有分機是變動的。
        assert re.fullmatch(r"\(02\) 0000-0000 分機 \d+", contact["phone"])
        assert re.fullmatch(r"\+886200000000,\d+", contact["tel"])


def test_sup_ac33_example_file_header_carries_all_four_warnings() -> None:
    head = "".join(EXAMPLE.read_text(encoding="utf-8").splitlines(True)[:4])

    assert "沒登入的人也看得到" in head
    assert "不要放密碼、金鑰、內部分機、VPN 資訊" in head
    assert "雙引號" in head
    assert "部署前檢查" in head and "重啟" in head


def test_sup_ac24_example_file_declares_everything_public() -> None:
    """範例檔頭的「所有內容視為公開」警語存在（SUP-R28）。"""
    assert "都當作「沒登入的人也看得到」" in EXAMPLE.read_text(
        encoding="utf-8"
    )


def test_sup_ac32_all_good_exits_zero_with_preview_and_counts(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    code, out = run(capsys, monkeypatch, good_dir(tmp_path))

    assert code == 0
    assert "[OK] identity.display_name" in out
    assert "[OK] branding.logo\n" not in out
    assert "[OK] branding.logo 處理後 320×96" in out
    assert "將會顯示：" in out and "使用單位名稱：示範公司" in out
    assert "錯誤 0 項，警告 0 項。" in out


def test_sup_ac32_unset_env_is_generic_mode_exit_zero(
    capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    code, out = run(capsys, monkeypatch, None)

    assert code == 0 and "通用模式" in out


@pytest.mark.skipif(os.geteuid() == 0, reason="root 不受檔案權限限制")
def test_sup_ac32_unreadable_file_is_plain_language_with_644(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    path = good_dir(tmp_path) / CONFIG_NAME
    path.chmod(0o000)
    try:
        code, out = run(capsys, monkeypatch, tmp_path)
    finally:
        path.chmod(0o644)

    assert code == 1
    assert f"[錯誤] {path}：無法讀取，權限不足" in out
    assert "644" in out


def test_sup_ac32_logo_case_mismatch_is_flagged_with_the_real_name(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    write_config(tmp_path, GOOD)
    (tmp_path / "Logo.png").write_bytes(png_bytes())

    code, out = run(capsys, monkeypatch, tmp_path)

    assert code == 1
    assert "[OK] branding.logo" not in out
    assert "[錯誤] branding.logo：找不到檔案" in out
    assert "找不到 `logo.png`，但有 `Logo.png`" in out


def test_sup_ac32_misspelled_section_gets_a_suggestion(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    text = (
        "schema_version = 1\n[[support.contact]]\n"
        'title = "窗口"\nphone = "0"\n'
    )

    code, out = run(capsys, monkeypatch, good_dir(tmp_path, text))

    assert code == 0  # 未知欄位只是警告
    assert "[警告] support.contact：" in out
    assert "是否要寫 `support.contacts`？" in out


def test_sup_ac32_strict_turns_warnings_into_failure(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    text = GOOD + "extra_field = 1\n"
    good_dir(tmp_path, text)

    relaxed, _ = run(capsys, monkeypatch, tmp_path)
    strict, out = run(capsys, monkeypatch, tmp_path, "--strict")

    assert (relaxed, strict) == (0, 1)
    assert "警告 1 項" in out


def test_sup_ac32_integer_phone_is_an_error_with_its_path(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    text = (
        "schema_version = 1\n[[support.contacts]]\n"
        'title = "窗口"\nphone = 12345\nemail = "a@example.test"\n'
    )

    code, out = run(capsys, monkeypatch, good_dir(tmp_path, text))

    assert code == 1
    assert "[錯誤] support.contacts[0].phone：必須是文字" in out


@pytest.mark.parametrize(
    "name, content, line",
    [
        ("logo.svg", b"<svg xmlns='x'/>", "[錯誤] branding.logo：不接受 SVG"),
        (
            "logo.png",
            png_bytes() + b"x" * (1024 * 1024),
            "[錯誤] branding.logo：檔案是空的或超過 1 MiB",
        ),
    ],
)
def test_sup_ac32_svg_and_oversized_logos_fail(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
    name: str,
    content: bytes,
    line: str,
) -> None:
    (tmp_path / name).write_bytes(content)
    write_config(tmp_path, GOOD.replace("logo.png", name))

    code, out = run(capsys, monkeypatch, tmp_path)

    assert code == 1
    assert line in out.splitlines()


def test_sup_ac32_low_resolution_logo_warns_with_conversion_advice(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    write_config(tmp_path, GOOD)
    (tmp_path / "logo.png").write_bytes(png_bytes((100, 40)))

    code, out = run(capsys, monkeypatch, tmp_path)
    strict, _ = run(capsys, monkeypatch, tmp_path, "--strict")

    assert code == 0 and strict == 1
    assert "[警告] branding.logo：解析度偏低" in out
    assert "另存成 PNG" in out


def test_sup_ac32_invalid_toml_is_an_error_with_the_line_only(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    write_config(tmp_path, "schema_version = 1\n[identity\n")

    code, out = run(capsys, monkeypatch, tmp_path)

    assert code == 1
    assert "不是合法的 TOML（約在第 2 行）" in out


def test_sup_ac32_unquoted_leading_zero_phone_is_a_toml_syntax_error(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """`phone = 0212345678` 在 TOML 是語法錯誤（前導 0），整份設定會退回
    通用模式，不只是丟掉該欄位。"""
    text = (
        "schema_version = 1\n[[support.contacts]]\n"
        'title = "窗口"\nphone = 0212345678\n'
    )

    code, out = run(capsys, monkeypatch, good_dir(tmp_path, text))

    assert code == 1
    assert "不是合法的 TOML（約在第 4 行）" in out
    assert "支援窗口：0 位" in out
    assert 'phone = "0212345678"' in out


def test_sup_ac32_configured_but_missing_file_exits_nonzero(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """環境變數有值、檔案不存在（`.env` 預設值加上沒建 config/）：
    結束碼 1；只有變數為空才是通用模式的 0。"""
    code, out = run(capsys, monkeypatch, tmp_path)

    assert code == 1 and "找不到設定檔" in out


def test_cli_diagnostics_do_not_require_application_logging(tmp_path):
    """#1253：獨立部署檢查仍直接印出必要診斷，不依賴 app handler。"""
    config = tmp_path / CONFIG_NAME
    config.write_text("schema_version = 1\n[identity]\ndisplay_name = 7\n")
    env = {**os.environ, ENV_VAR: str(config)}
    result = subprocess.run(
        [sys.executable, "-m", "app.cli.validate_deployment_config"],
        env=env,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 1
    assert result.stdout.count("identity.display_name") == 1
    assert "錯誤 1 項" in result.stdout
    assert "identity.display_name" not in result.stderr
