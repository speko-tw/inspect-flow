"""SUP-AC29：部署 Logo 的載入、驗證與重編。"""

import hashlib
import logging
import os
import random
import struct
import zlib
from io import BytesIO
from pathlib import Path

import pytest
from PIL import Image
from PIL.PngImagePlugin import PngInfo

from app.deployment_config import (
    ENV_VAR,
    LoadedDeployment,
    evaluate_deployment_config,
    load_deployment_config,
)
from tests.deployment_config.support import png_bytes, write_config

BASE = 'schema_version = 1\n[branding]\nlogo = "logo.png"\n'


def load(directory: Path, text: str = BASE) -> LoadedDeployment:
    return evaluate_deployment_config(write_config(directory, text))


def error_paths(loaded: LoadedDeployment) -> list[str]:
    return [i.path for i in loaded.errors]


def decode(png: bytes) -> Image.Image:
    return Image.open(BytesIO(png))


@pytest.mark.parametrize("fmt", ["PNG", "JPEG", "WEBP"])
def test_sup_ac29_accepts_three_formats_and_reencodes_to_rgba_png(
    tmp_path: Path, fmt: str
) -> None:
    # 副檔名故意都叫 .png：格式以實際解碼為準，不信副檔名。
    (tmp_path / "logo.png").write_bytes(png_bytes(fmt=fmt))

    loaded = load(tmp_path)

    assert loaded.errors == () and loaded.warnings == ()
    image = decode(loaded.logos["light"].png)
    assert image.format == "PNG" and image.mode == "RGBA"
    assert image.size == (320, 96)


def test_sup_ac29_longest_edge_is_capped_at_800(tmp_path: Path) -> None:
    (tmp_path / "logo.png").write_bytes(png_bytes((1600, 900), fmt="JPEG"))

    logo = load(tmp_path).logos["light"]

    assert (logo.width, logo.height) == (800, 450)
    assert decode(logo.png).size == (800, 450)


def test_sup_ac29_metadata_and_trailing_data_are_removed(
    tmp_path: Path,
) -> None:
    info = PngInfo()
    info.add_text("Comment", "DEMO-METADATA")
    buffer = BytesIO()
    Image.new("RGB", (320, 96)).save(buffer, "PNG", pnginfo=info)
    (tmp_path / "logo.png").write_bytes(buffer.getvalue() + b"TRAILING-DATA")

    png = load(tmp_path).logos["light"].png

    assert b"DEMO-METADATA" not in png and b"TRAILING-DATA" not in png
    assert decode(png).info == {}


def test_sup_ac29_version_is_a_hash_of_the_processed_bytes(
    tmp_path: Path,
) -> None:
    (tmp_path / "logo.png").write_bytes(png_bytes())

    logo = load(tmp_path).logos["light"]

    assert logo.version == hashlib.sha256(logo.png).hexdigest()[:12]


def animated_webp() -> bytes:
    buffer = BytesIO()
    Image.new("RGB", (320, 96), "navy").save(
        buffer,
        "WEBP",
        save_all=True,
        append_images=[Image.new("RGB", (320, 96), "white")],
        duration=100,
    )
    return buffer.getvalue()


def noisy_png(side: int) -> bytes:
    pixels = random.Random(0).randbytes(side * side * 3)
    buffer = BytesIO()
    Image.frombytes("RGB", (side, side), pixels).save(buffer, "PNG")
    return buffer.getvalue()


def big_pixels_png() -> bytes:
    buffer = BytesIO()
    Image.new("RGB", (2001, 2000)).save(buffer, "PNG")
    return buffer.getvalue()


SVG = b'<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'


@pytest.mark.parametrize(
    "name, content",
    [
        ("logo.png", SVG),
        ("logo.svg", SVG),
        ("logo.png", b"just text, not an image"),
        ("logo.png", b""),
        ("logo.png", animated_webp()),
        ("logo.png", png_bytes() + b"x" * (1024 * 1024)),
        ("logo.png", big_pixels_png()),
        ("logo.png", noisy_png(500)),
    ],
    ids=[
        "svg-as-png",
        "svg-file",
        "text",
        "empty",
        "animated",
        "over-1mib",
        "over-4m-pixels",
        "processed-over-512kib",
    ],
)
def test_sup_ac29_rejects_bad_files_and_keeps_the_rest(
    tmp_path: Path, name: str, content: bytes
) -> None:
    (tmp_path / name).write_bytes(content)
    text = (
        'schema_version = 1\n[identity]\ndisplay_name = "示範公司"\n'
        f'[branding]\nlogo = "{name}"\n'
    )

    loaded = load(tmp_path, text)

    assert error_paths(loaded) == ["branding.logo"]
    assert loaded.logos == {}
    assert loaded.profile.branding.logo is None
    assert loaded.profile.identity.display_name == "示範公司"


def test_noisy_fixture_is_under_the_original_limit_but_over_the_output() -> (
    None
):
    assert len(noisy_png(500)) <= 1024 * 1024


@pytest.mark.parametrize(
    "value", ["../logo.png", "sub/logo.png", "lo go.png", "x" * 65, "..", "."]
)
def test_sup_ac29_filename_must_be_a_plain_safe_name(
    tmp_path: Path, value: str
) -> None:
    (tmp_path / "logo.png").write_bytes(png_bytes())

    loaded = load(
        tmp_path, f'schema_version = 1\n[branding]\nlogo = "{value}"\n'
    )

    assert error_paths(loaded) == ["branding.logo"]
    assert loaded.logos == {}


def test_sup_ac29_symlink_pointing_outside_the_directory_is_refused(
    tmp_path: Path,
) -> None:
    outside = tmp_path / "outside.png"
    outside.write_bytes(png_bytes())
    config_dir = tmp_path / "config"
    config_dir.mkdir()
    (config_dir / "logo.png").symlink_to(outside)

    loaded = load(config_dir)

    assert error_paths(loaded) == ["branding.logo"]
    assert "資料夾內" in loaded.errors[0].reason


def test_sup_ac29_symlink_inside_the_directory_is_allowed(
    tmp_path: Path,
) -> None:
    (tmp_path / "real.png").write_bytes(png_bytes())
    (tmp_path / "logo.png").symlink_to(tmp_path / "real.png")

    assert load(tmp_path).errors == ()


def test_sup_ac29_missing_file_and_directory_are_errors(
    tmp_path: Path,
) -> None:
    missing = load(tmp_path)
    (tmp_path / "logo.png").mkdir()
    directory = load(tmp_path)

    assert "找不到" in missing.errors[0].reason
    assert directory.errors[0].reason == "不是檔案"


def test_sup_ac32_case_mismatch_gets_a_hint(tmp_path: Path) -> None:
    (tmp_path / "Logo.png").write_bytes(png_bytes())

    loaded = load(tmp_path)

    hint = loaded.errors[0].hint or ""
    assert "`logo.png`" in hint and "`Logo.png`" in hint


@pytest.mark.skipif(os.geteuid() == 0, reason="root 不受檔案權限限制")
def test_sup_ac29_unreadable_logo_is_explained(tmp_path: Path) -> None:
    logo = tmp_path / "logo.png"
    logo.write_bytes(png_bytes())
    logo.chmod(0o000)
    try:
        loaded = load(tmp_path)
    finally:
        logo.chmod(0o644)

    assert "權限不足" in loaded.errors[0].reason
    assert "644" in (loaded.errors[0].hint or "")


def test_sup_ac29_low_resolution_is_only_a_warning(tmp_path: Path) -> None:
    (tmp_path / "logo.png").write_bytes(png_bytes((120, 40)))

    loaded = load(tmp_path)

    assert loaded.errors == ()
    assert [w.path for w in loaded.warnings] == ["branding.logo"]
    assert "light" in loaded.logos


def test_sup_ac29_dark_without_light_is_ignored_with_a_warning(
    tmp_path: Path,
) -> None:
    (tmp_path / "dark.png").write_bytes(png_bytes())

    loaded = load(
        tmp_path, 'schema_version = 1\n[branding]\nlogo_dark = "dark.png"\n'
    )

    assert loaded.errors == () and loaded.logos == {}
    assert [w.path for w in loaded.warnings] == ["branding.logo_dark"]
    assert loaded.profile.branding.logo is None


def test_sup_ac29_dark_is_ignored_when_the_light_logo_failed(
    tmp_path: Path,
) -> None:
    (tmp_path / "dark.png").write_bytes(png_bytes())

    loaded = load(
        tmp_path,
        'schema_version = 1\n[branding]\nlogo = "nope.png"\n'
        'logo_dark = "dark.png"\n',
    )

    assert error_paths(loaded) == ["branding.logo"]
    assert loaded.logos == {}
    assert [w.path for w in loaded.warnings] == ["branding.logo_dark"]


def test_sup_ac29_light_and_dark_versions_are_independent(
    tmp_path: Path,
) -> None:
    text = (
        'schema_version = 1\n[branding]\nlogo = "logo.png"\n'
        'logo_dark = "dark.png"\n'
    )
    (tmp_path / "logo.png").write_bytes(png_bytes(color="navy"))
    (tmp_path / "dark.png").write_bytes(png_bytes(color="white"))
    first = load(tmp_path, text)
    (tmp_path / "dark.png").write_bytes(png_bytes(color="gray"))
    second = load(tmp_path, text)

    assert first.logos["light"].version == second.logos["light"].version
    assert first.logos["dark"].version != second.logos["dark"].version


def test_sup_ac29_alt_falls_back_to_display_name(tmp_path: Path) -> None:
    (tmp_path / "logo.png").write_bytes(png_bytes())
    base = 'schema_version = 1\n[branding]\nlogo = "logo.png"\n'

    plain = load(tmp_path, base)
    named = load(tmp_path, base + '[identity]\ndisplay_name = "示範公司"\n')
    explicit = load(
        tmp_path,
        'schema_version = 1\n[identity]\ndisplay_name = "示範公司"\n'
        '[branding]\nlogo = "logo.png"\nlogo_alt = "示範標誌"\n',
    )

    assert plain.profile.branding.logo.alt is None  # type: ignore[union-attr]
    assert named.profile.branding.logo.alt == "示範公司"  # type: ignore[union-attr]
    assert explicit.profile.branding.logo.alt == "示範標誌"  # type: ignore[union-attr]


def test_sup_ac29_errors_log_only_paths_and_reasons(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    (tmp_path / "logo.png").write_bytes(b"SENTINEL-FILE-CONTENT")
    path = write_config(tmp_path, BASE)
    monkeypatch.setenv(ENV_VAR, str(path))

    with caplog.at_level(logging.INFO, logger="app.deployment_config"):
        load_deployment_config()

    assert "SENTINEL" not in caplog.text
    assert "branding.logo" in caplog.text


def test_sup_ac29_logo_is_held_in_memory_after_startup(
    tmp_path: Path,
) -> None:
    (tmp_path / "logo.png").write_bytes(png_bytes())
    loaded = load(tmp_path)

    (tmp_path / "logo.png").unlink()

    assert decode(loaded.logos["light"].png).size == (320, 96)


def png_with_broken_exif() -> bytes:
    """eXIf chunk 內容不是 TIFF：Pillow 的 exif_transpose 會丟
    SyntaxError（不是 LogoImageError，也不是 OSError／ValueError）。"""
    png = png_bytes()
    body = b"not a tiff"
    chunk = struct.pack(">I", len(body)) + b"eXIf" + body
    chunk += struct.pack(">I", zlib.crc32(b"eXIf" + body))
    at = png.index(b"IDAT") - 4
    return png[:at] + chunk + png[at:]


def webp_with_broken_exif() -> bytes:
    """WebP 的 EXIF 內容不是 TIFF（目前的 Pillow 同樣丟 SyntaxError）。"""
    buffer = BytesIO()
    Image.new("RGB", (320, 96), "navy").save(
        buffer, "WEBP", exif=b"not a tiff"
    )
    return buffer.getvalue()


def jpeg_with_broken_exif() -> bytes:
    """APP1「Exif」段後面接垃圾。"""
    jpeg = png_bytes(fmt="JPEG")
    payload = b"Exif\x00\x00" + b"II*\x00\xff\xff\xff\xff" + b"garbage" * 4
    segment = b"\xff\xe1" + struct.pack(">H", len(payload) + 2) + payload
    return jpeg[:2] + segment + jpeg[2:]


@pytest.mark.parametrize(
    "content",
    [
        png_with_broken_exif(),
        jpeg_with_broken_exif(),
        webp_with_broken_exif(),
    ],
    ids=["png", "jpeg", "webp"],
)
def test_sup_ac26_undecodable_logo_never_blocks_startup(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    content: bytes,
) -> None:
    """Pillow 的非預期例外只代表「沒有這張 Logo」，不得讓啟動失敗。"""
    from app.main import create_app

    (tmp_path / "logo.png").write_bytes(content)
    path = write_config(
        tmp_path,
        BASE + '[identity]\ndisplay_name = "示範公司"\n',
    )
    monkeypatch.setenv(ENV_VAR, str(path))

    app = create_app()

    loaded = app.state.deployment
    # 損壞 EXIF 是否丟例外因 Pillow 版本而異，所以不斷言有無錯誤，
    # 只要求啟動不拋，且名稱等其他設定照常套用。
    assert loaded.applied and loaded.config.identity.display_name == "示範公司"


def test_sup_ac26_broken_exif_png_is_reported_by_type_name_only(
    tmp_path: Path,
) -> None:
    (tmp_path / "logo.png").write_bytes(png_with_broken_exif())

    loaded = load(tmp_path)

    assert error_paths(loaded) == ["branding.logo"]
    assert loaded.errors[0].reason.startswith("無法解碼這張影像（")
    assert "not a tiff" not in loaded.errors[0].reason
    assert loaded.logos == {}


def test_sup_ac32_cli_reports_undecodable_logo_without_a_traceback(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.cli.validate_deployment_config import main

    (tmp_path / "logo.png").write_bytes(png_with_broken_exif())
    monkeypatch.setenv(ENV_VAR, str(write_config(tmp_path, BASE)))

    code = main([])

    out = capsys.readouterr()
    assert code == 1
    assert "[錯誤] branding.logo：無法解碼這張影像" in out.out
    assert "Traceback" not in out.out + out.err


def test_png_metadata_mentioning_svg_is_not_mistaken_for_svg(
    tmp_path: Path,
) -> None:
    info = PngInfo()
    info.add_text("Comment", "exported via <svg tool>")
    buffer = BytesIO()
    Image.new("RGB", (320, 96)).save(buffer, "PNG", pnginfo=info)
    (tmp_path / "logo.png").write_bytes(buffer.getvalue())

    assert load(tmp_path).errors == ()


def test_corrupt_non_svg_text_that_looks_like_svg_gets_the_svg_message(
    tmp_path: Path,
) -> None:
    (tmp_path / "logo.png").write_bytes(SVG)

    assert load(tmp_path).errors[0].reason == "不接受 SVG"


def test_unexpected_loader_failure_falls_back_to_generic_mode(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    from app.deployment_config import loader
    from app.main import create_app

    def explode(path: Path | None) -> LoadedDeployment:
        raise RuntimeError("SENTINEL-不可出現")

    path = write_config(tmp_path, "schema_version = 1\n")
    monkeypatch.setattr(loader, "_evaluate", explode)
    monkeypatch.setenv(ENV_VAR, str(path))

    with caplog.at_level(logging.INFO, logger="app.deployment_config"):
        app = create_app()

    loaded = app.state.deployment
    assert not loaded.applied
    reason = loaded.errors[0].reason
    assert "RuntimeError" in reason and "test_logos.py:" in reason
    assert "explode" in reason
    assert "SENTINEL" not in reason
    errors = [r for r in caplog.records if r.levelno == logging.ERROR]
    assert errors and "RuntimeError" in errors[0].getMessage()
    assert "SENTINEL" not in caplog.text


def test_sup_ac26_broken_exif_webp_is_reported_without_a_traceback(
    tmp_path: Path,
) -> None:
    (tmp_path / "logo.png").write_bytes(webp_with_broken_exif())

    loaded = load(tmp_path)

    assert error_paths(loaded) == ["branding.logo"]
    assert loaded.errors[0].reason.startswith("無法解碼這張影像（")
    assert "not a tiff" not in loaded.errors[0].reason
