"""SUP-AC28～AC31：部署 Logo 端點、profile 的 logo 區塊與獨立性。"""

import ast
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.auth.sessions import SESSION_COOKIE_NAME
from app.deployment_config import ENV_VAR
from app.main import create_app
from tests.api.test_company_profile import (  # noqa: F401
    company_api,
    image_bytes,
    upload_logo,
)
from tests.deployment_config.support import (
    copy_fixture,
    png_bytes,
    write_config,
)

PROFILE = "/api/v1/deployment/profile"
LOGO = "/api/v1/deployment/logo"
IMMUTABLE = "public, max-age=31536000, immutable"
APP_DIR = Path(__file__).resolve().parents[2] / "app"


def client_for(
    monkeypatch: pytest.MonkeyPatch, config: Path | None
) -> TestClient:
    if config is None:
        monkeypatch.delenv(ENV_VAR, raising=False)
    else:
        monkeypatch.setenv(ENV_VAR, str(config))
    return TestClient(create_app(), base_url="https://testserver")


@pytest.fixture
def full_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    return client_for(monkeypatch, copy_fixture("full", tmp_path / "config"))


def versions(client: TestClient) -> dict[str, str]:
    logo = client.get(PROFILE).json()["branding"]["logo"]
    return {
        "light": logo["light"]["version"],
        "dark": logo["dark"]["version"],
    }


def test_sup_ac28_profile_logo_block_has_alt_and_per_theme_images(
    full_client: TestClient,
) -> None:
    logo = full_client.get(PROFILE).json()["branding"]["logo"]

    assert set(logo) == {"alt", "light", "dark"}
    assert logo["alt"] == "示範公司標誌"
    for theme in ("light", "dark"):
        assert set(logo[theme]) == {"version", "width", "height"}
        assert (logo[theme]["width"], logo[theme]["height"]) == (320, 96)
        assert re.fullmatch(r"[0-9a-f]{12}", logo[theme]["version"])
    # 不回網址：子路徑部署時網址會錯，由前端組。
    assert "http" not in str(logo) and "/api" not in str(logo)


def test_sup_ac28_light_only_config_has_null_dark(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "logo.png").write_bytes(png_bytes())
    path = write_config(
        tmp_path, 'schema_version = 1\n[branding]\nlogo = "logo.png"\n'
    )
    client = client_for(monkeypatch, path)

    logo = client.get(PROFILE).json()["branding"]["logo"]

    assert logo["dark"] is None and logo["alt"] is None
    assert client.get(f"{LOGO}/dark").status_code == 404
    assert client.get(f"{LOGO}/light").status_code == 200


@pytest.mark.parametrize("theme", ["light", "dark"])
def test_sup_ac30_matching_version_is_immutable(
    full_client: TestClient, theme: str
) -> None:
    version = versions(full_client)[theme]

    response = full_client.get(f"{LOGO}/{theme}", params={"v": version})

    assert response.status_code == 200
    assert response.headers["cache-control"] == IMMUTABLE
    assert response.headers["etag"] == f'"{version}"'
    assert response.headers["content-type"] == "image/png"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.content.startswith(b"\x89PNG")


def test_sup_ac30_missing_or_wrong_version_is_not_immutable(
    full_client: TestClient,
) -> None:
    found = versions(full_client)
    urls = [
        f"{LOGO}/dark",
        f"{LOGO}/dark?v=deadbeef0000",
        # 拿淺色版的 version 去要深色圖也不能命中 immutable。
        f"{LOGO}/dark?v={found['light']}",
        f"{LOGO}/light?v=",
    ]

    for url in urls:
        response = full_client.get(url)
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-cache", url
        assert "immutable" not in response.headers["cache-control"]
        assert response.headers["etag"]


def test_sup_ac30_illegal_variant_is_422_and_missing_logo_is_404(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, full_client: TestClient
) -> None:
    generic = client_for(monkeypatch, None)

    illegal = full_client.get(f"{LOGO}/sepia")
    absent = generic.get(f"{LOGO}/light")

    assert illegal.status_code == 422
    assert illegal.json()["error"]["code"] == "request.validation_failed"
    assert absent.status_code == 404
    assert absent.json()["error"]["code"] == "resource.not_found"


def test_sup_ac30_no_login_and_no_cookie_handling(
    full_client: TestClient,
) -> None:
    cookie = {"Cookie": f"{SESSION_COOKIE_NAME}=not-a-real-session"}

    plain = full_client.get(f"{LOGO}/light")
    with_cookie = full_client.get(f"{LOGO}/light", headers=cookie)

    assert with_cookie.status_code == 200
    assert plain.content == with_cookie.content
    for response in (plain, with_cookie):
        assert "set-cookie" not in response.headers
        assert "cookie" not in response.headers.get("vary", "").lower()


def test_sup_ac30_replacing_only_the_dark_image_changes_only_its_version(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    config_dir = tmp_path / "config"
    path = copy_fixture("full", config_dir)
    first = versions(client_for(monkeypatch, path))
    old_dark_url = f"{LOGO}/dark?v={first['dark']}"
    (config_dir / "logo-dark.png").write_bytes(png_bytes(color="gray"))

    restarted = client_for(monkeypatch, path)
    second = versions(restarted)

    assert second["light"] == first["light"]
    assert second["dark"] != first["dark"]
    stale = restarted.get(old_dark_url)
    assert stale.headers["cache-control"] == "no-cache"


def test_sup_ac30_logo_urls_work_under_a_base_path(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("INSPECTFLOW_BASE_PATH", "/inspectflow")
    client = client_for(monkeypatch, copy_fixture("full", tmp_path))

    version = versions(client)["light"]
    response = client.get(f"{LOGO}/light", params={"v": version})

    assert response.status_code == 200
    assert response.headers["cache-control"] == IMMUTABLE


@pytest.fixture
def deployed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """先設好部署設定檔環境變數，再建立公司頁用的 app。"""
    path = copy_fixture("full", tmp_path / "config")
    monkeypatch.setenv(ENV_VAR, str(path))
    return path


def test_sup_ac31_company_logo_and_deployment_logo_are_independent(
    deployed: Path,
    company_api,  # noqa: F811
) -> None:
    client, path, _, _ = company_api
    before_profile = client.get(PROFILE).json()
    before_logo = client.get(f"{LOGO}/light").content

    assert (
        upload_logo(client, path, image_bytes(color="gold")).status_code == 200
    )
    company_logo = client.get(path + "/logo").content

    assert client.get(PROFILE).json() == before_profile
    assert client.get(f"{LOGO}/light").content == before_logo
    assert company_logo != before_logo


def _assert_mail_identity_only(source: str) -> None:
    """PDP-R42 僅允許 CLI 取使用單位名稱，不能拿到 Logo 或設定物件。"""
    tree = ast.parse(source)
    imports = [
        node
        for node in ast.walk(tree)
        if isinstance(node, ast.ImportFrom)
        and (node.module or "").startswith("app.deployment_config")
    ]
    assert len(imports) == 1
    assert imports[0].module == "app.deployment_config"
    assert [(item.name, item.asname) for item in imports[0].names] == [
        ("load_deployment_config", None)
    ]
    assert not any(
        isinstance(node, ast.Import)
        and any(
            item.name.startswith("app.deployment_config")
            for item in node.names
        )
        for node in ast.walk(tree)
    )
    references = [
        node
        for node in ast.walk(tree)
        if isinstance(node, ast.Name) and node.id == "load_deployment_config"
    ]
    assert len(references) == 1
    parents = {
        child: parent
        for parent in ast.walk(tree)
        for child in ast.iter_child_nodes(parent)
    }
    node = parents[references[0]]
    assert isinstance(node, ast.Call) and node.func is references[0]
    for name in ("config", "identity", "display_name"):
        parent = parents[node]
        assert isinstance(parent, ast.Attribute)
        assert parent.value is node and parent.attr == name
        node = parent


def test_sup_ac31_deployment_config_is_only_used_by_its_own_endpoints() -> (
    None
):
    """報告、信件與 PDF 不得使用部署 Logo（SUP-R37）：部署設定只由
    啟動載入、公開端點與部署檢查使用；PDP-R42 的 CLI 窄例外只准
    讀 identity.display_name，並以 AST 保持 Logo 的隔離限制。"""
    mail_cli = APP_DIR / "cli" / "mail_test.py"
    _assert_mail_identity_only(mail_cli.read_text(encoding="utf-8"))
    allowed = {
        mail_cli,
        APP_DIR / "main.py",
        APP_DIR / "api" / "v1" / "deployment.py",
        APP_DIR / "cli" / "validate_deployment_config.py",
    }
    offenders = [
        str(path.relative_to(APP_DIR))
        for path in APP_DIR.rglob("*.py")
        if "deployment_config" not in path.parts
        and path not in allowed
        and "app.deployment_config" in path.read_text(encoding="utf-8")
    ]

    assert offenders == []


def test_mail_cli_identity_exception_still_rejects_deployment_logo() -> None:
    """負向探針：即使檔案在窄例外名單，改讀 Logo 仍須失敗。"""
    source = (APP_DIR / "cli" / "mail_test.py").read_text(encoding="utf-8")
    needle = ".config.identity.display_name"
    assert source.count(needle) == 1
    with pytest.raises(AssertionError):
        _assert_mail_identity_only(
            source.replace(needle, ".config.branding.logo")
        )
