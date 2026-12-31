"""檢查簡易部署的 Compose 設定，不連線 Docker daemon。"""

from __future__ import annotations

import ast
import copy
import json
import os
import re
import subprocess
import sys
import tempfile
import textwrap
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]


MAIL_ENVIRONMENT_NAMES = {
    "INSPECTFLOW_MAIL_MAX_ATTEMPTS",
    "INSPECTFLOW_SMTP_TLS_MODE",
    "INSPECTFLOW_MAIL_GENERATION",
    "INSPECTFLOW_PUBLIC_BASE_URL",
    "INSPECTFLOW_MAIL_TEST_INTERVAL_SECONDS",
    "INSPECTFLOW_SMTP_FROM_ADDRESS",
    "INSPECTFLOW_SMTP_FROM_NAME",
    "INSPECTFLOW_SMTP_REPLY_TO",
    "INSPECTFLOW_SMTP_TIMEOUT_SECONDS",
    "INSPECTFLOW_MAIL_MAX_AGE_SECONDS",
    "INSPECTFLOW_SMTP_PORT",
    "INSPECTFLOW_MAIL_ENVIRONMENT",
    "INSPECTFLOW_MAIL_RETRY_SECONDS",
    "INSPECTFLOW_SMTP_USERNAME",
    "INSPECTFLOW_SMTP_PASSWORD",
    "INSPECTFLOW_SMTP_HOST",
    "INSPECTFLOW_SMTP_CA_FILE",
    "INSPECTFLOW_MAIL_MODE",
    "INSPECTFLOW_MAIL_OVERDUE_TIME",
    "INSPECTFLOW_MAIL_OVERDUE_WEEKDAYS",
}


def check_mail_environment(
    services: dict[str, Any], *, root: Path = ROOT
) -> None:
    """PDP-R39：Compose 必須傳入完整郵件設定，預設不外寄。"""
    environment = services["app"]["environment"]
    required = MAIL_ENVIRONMENT_NAMES
    source = ast.parse(
        (root / "backend/app/mail/settings.py").read_text(encoding="utf-8")
    )
    declared = {
        "INSPECTFLOW_" + node.args[0].value
        for node in ast.walk(source)
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id in {"env", "_positive"}
        and node.args
        and isinstance(node.args[0], ast.Constant)
        and isinstance(node.args[0].value, str)
    }
    require(declared == required, "settings 郵件欄位與檢查目錄不一致")
    for path in (root / ".env.example", root / "deploy/.env.example"):
        names = set(
            re.findall(
                r"^(INSPECTFLOW_(?:MAIL_\w+|SMTP_\w+|PUBLIC_BASE_URL))=",
                path.read_text(encoding="utf-8"),
                re.MULTILINE,
            )
        )
        require(names == required, f"{path.name} 郵件欄位與 settings 不一致")
    actual = {
        name
        for name in environment
        if name.startswith(("INSPECTFLOW_MAIL_", "INSPECTFLOW_SMTP_"))
        or name == "INSPECTFLOW_PUBLIC_BASE_URL"
    }
    require(actual == required, "app 郵件欄位與 settings 不一致")
    require(environment["INSPECTFLOW_MAIL_MODE"] == "off", "預設必須 off")
    require(
        environment["INSPECTFLOW_SMTP_TLS_MODE"] == "starttls-required",
        "預設 SMTP 必須要求 STARTTLS",
    )


def check_support_attempt_environment(services: dict[str, Any]) -> None:
    """嘗試額度留空，讓程式依成功額度套用三倍預設。"""
    key = "INSPECTFLOW_SUPPORT_ATTEMPT_PER_HOUR"
    environment = services["app"]["environment"]
    require(key in environment, "app 缺少問題回報嘗試額度")
    require(environment[key] == "", "未設定嘗試額度時必須傳入空值")
    for path in (ROOT / ".env.example", ROOT / "deploy/.env.example"):
        require(
            f"{key}=\n" in path.read_text(encoding="utf-8"),
            f"{path.name} 嘗試額度範例必須留空",
        )


def render_config(
    files: tuple[str, ...], env: dict[str, str]
) -> dict[str, Any]:
    """呼叫 Compose CLI 輸出 JSON 設定，不會啟動 Docker。"""
    command = ["docker", "compose"]
    for compose_file in files:
        command.extend(("-f", compose_file))
    command.extend(("config", "--format", "json"))
    result = subprocess.run(
        command,
        check=True,
        capture_output=True,
        cwd=ROOT,
        env=env,
        text=True,
    )
    return json.loads(result.stdout)


def require(condition: bool, message: str) -> None:
    """缺少部署契約時回報可辨識的錯誤。"""
    if not condition:
        raise ValueError(message)


def volume_targets(service: dict[str, Any]) -> set[tuple[str, str, str]]:
    """整理服務掛載的型別、來源與容器路徑。"""
    return {
        (mount["type"], mount.get("source", ""), mount["target"])
        for mount in service.get("volumes", [])
    }


def config_mounts(service: dict[str, Any]) -> list[dict[str, Any]]:
    """取出服務掛到 /config 的項目。"""
    return [
        mount
        for mount in service.get("volumes", [])
        if mount["target"] == "/config"
    ]


def check_config_mount(services: dict[str, Any], source: str) -> None:
    """DPL-R10：部署設定檔目錄只以唯讀 bind 掛給提供 HTTP 的 app。"""
    mounts = config_mounts(services["app"])
    require(len(mounts) == 1, "app 必須恰有一個 /config 掛載。")
    mount = mounts[0]
    require(
        mount["type"] == "bind"
        and Path(mount["source"]).resolve() == Path(source).resolve(),
        f"/config 必須是來源為 {source} 的 bind mount。",
    )
    require(mount.get("read_only") is True, "/config 必須唯讀掛載。")
    require(
        services["app"]["environment"].get("INSPECTFLOW_DEPLOYMENT_CONFIG")
        == "/config/inspectflow.toml",
        "app 必須設定 INSPECTFLOW_DEPLOYMENT_CONFIG。",
    )
    for name, service in services.items():
        require(
            name == "app" or not config_mounts(service),
            f"{name} 不得掛載 /config，設定檔只給 app。",
        )


def check_config_mount_negative_cases(
    services: dict[str, Any], source: str
) -> None:
    """負向案例：檢查本身必須能抓到常見的設定失誤。"""
    writable = copy.deepcopy(services)
    config_mounts(writable["app"])[0]["read_only"] = False
    leaked = copy.deepcopy(services)
    leaked["migrate"].setdefault("volumes", []).append(
        copy.deepcopy(config_mounts(services["app"])[0])
    )
    missing = copy.deepcopy(services)
    missing["app"]["volumes"] = [
        m for m in missing["app"]["volumes"] if m["target"] != "/config"
    ]
    unset = copy.deepcopy(services)
    unset["app"]["environment"].pop("INSPECTFLOW_DEPLOYMENT_CONFIG")
    for label, broken in (
        ("移除 :ro", writable),
        ("掛到 migrate", leaked),
        ("沒有 /config 掛載", missing),
        ("沒有環境變數", unset),
    ):
        try:
            check_config_mount(broken, source)
        except ValueError:
            continue
        raise ValueError(f"負向案例「{label}」應讓檢查失敗，卻通過了。")


def check_env_example() -> None:
    """DPL-R10：.env.example 要列出三個設定檔變數並預設填路徑。"""
    lines = (ROOT / "deploy/.env.example").read_text(encoding="utf-8")
    for line in (
        "INSPECTFLOW_DEPLOYMENT_CONFIG=/config/inspectflow.toml",
        "INSPECTFLOW_CONFIG_DIR=",
        "INSPECTFLOW_CONFIG_SELINUX=",
    ):
        require(line in lines.splitlines(), f".env.example 缺少 {line}。")


def check_image_tags() -> None:
    """直接執行 workflow 的驗證片段，避免測試與發布規則分歧。"""
    workflow = (ROOT / ".github/workflows/publish-image.yml").read_text(
        encoding="utf-8"
    )
    step = workflow.split("      - name: Validate image tag\n", 1)[1]
    step = step.split("      - uses:", 1)[0]
    require(
        "          REF: ${{ github.ref }}\n" in step,
        "手動發布必須以 github.ref 檢查來源分支。",
    )
    snippet = textwrap.dedent(
        step.split("          python - <<'PY'\n", 1)[1].split(
            "          PY\n", 1
        )[0]
    )
    cases = (
        ("push", "v0.5.2", "0.5.2", "refs/tags/v0.5.2", None),
        ("push", "v0.5.2", "0.5.1", "refs/tags/v0.5.2", "version PR"),
        ("push", "vlatest", "0.5.2", "refs/tags/vlatest", "release tags"),
        ("push", "v1.2.3-rc", "0.5.2", "refs/tags/v1.2.3-rc", "release tags"),
        (
            "workflow_dispatch",
            "pilot-test",
            "0.5.2",
            "refs/heads/topic",
            "from main",
        ),
        ("workflow_dispatch", "pilot-test", "0.5.2", "refs/heads/main", None),
        (
            "workflow_dispatch",
            "latest",
            "0.5.2",
            "refs/heads/main",
            "release tags",
        ),
        (
            "workflow_dispatch",
            "1.2.3-rc",
            "0.5.2",
            "refs/heads/main",
            "release tags",
        ),
        (
            "workflow_dispatch",
            "pilot-test",
            "0.5.2",
            "refs/tags/main",
            "from main",
        ),
        ("push", "vpilot-test", "0.5.2", "refs/tags/vpilot-test", None),
        ("push", "vbad/tag", "0.5.2", "refs/tags/vbad/tag", "invalid Docker"),
        ("push", "0.5.2", "0.5.2", "refs/tags/0.5.2", "start with v"),
    )
    with tempfile.TemporaryDirectory(prefix="image-tag-check-") as tmp:
        directory = Path(tmp)
        for event, tag, version, ref, error in cases:
            # VERSION 的空白也須與正式執行時採相同處理。
            (directory / "VERSION").write_text(
                f"  {version} \n", encoding="utf-8"
            )
            output = directory / "output"
            output.write_text("", encoding="utf-8")
            env = os.environ.copy()
            env.update(
                EVENT_NAME=event,
                REF_NAME=tag,
                REF=ref,
                INPUT_TAG=tag,
                GITHUB_OUTPUT=str(output),
                GITHUB_SHA="1234567890abcdef",
            )
            result = subprocess.run(
                [sys.executable, "-c", snippet],
                cwd=directory,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            if error is None:
                value = tag[1:] if event == "push" else tag
                stable = str(event == "push" and tag == "v0.5.2").lower()
                expected = f"commit=1234567\nvalue={value}\nstable={stable}\n"
                require(
                    result.returncode == 0
                    and output.read_text(encoding="utf-8") == expected,
                    f"{event} {tag} 應成功且輸出正確：{result.stderr}",
                )
            else:
                require(
                    result.returncode != 0
                    and error in result.stderr
                    and not output.read_text(encoding="utf-8"),
                    f"{event} {tag} 應拒絕並說明原因：{result.stderr}",
                )
            print(
                f"Image tag: {event} {tag} VERSION={version} {ref}: "
                f"exit={result.returncode} PASS"
            )
    print("Image tag checks passed (no image published).")


def main() -> int:
    """檢查預設具名 volume 與選用的主機資料夾 設定。"""
    check_image_tags()
    env = os.environ.copy()
    for name in MAIL_ENVIRONMENT_NAMES | {
        "INSPECTFLOW_SUPPORT_ATTEMPT_PER_HOUR",
    }:
        env.pop(name, None)
    env.update(
        {
            "INSPECTFLOW_IMAGE_TAG": "compose-config-check",
            "INSPECTFLOW_HOST_PORT": "8080",
            "INSPECTFLOW_BIND_ADDRESS": "127.0.0.1",
            "INSPECTFLOW_ENABLE_API_DOCS": "",
            "INSPECTFLOW_ALLOWED_ORIGINS": "",
            "INSPECTFLOW_DATA_DIR": "",
            "INSPECTFLOW_UPLOADS_DIR": "",
            "INSPECTFLOW_DEPLOYMENT_CONFIG": "/config/inspectflow.toml",
            "INSPECTFLOW_CONFIG_DIR": "",
            "INSPECTFLOW_CONFIG_SELINUX": "",
        }
    )
    default = render_config(("compose.yaml",), env)
    services = default["services"]
    rehearsal = render_config(
        ("compose.yaml", "deploy/compose.mail-dry-run.yaml"),
        {
            **env,
            "INSPECTFLOW_MAIL_MODE": "on",
            "INSPECTFLOW_MAIL_ENVIRONMENT": "production",
        },
    )["services"]["app"]["environment"]
    require(
        rehearsal["INSPECTFLOW_MAIL_MODE"] == "dry-run"
        and rehearsal["INSPECTFLOW_MAIL_ENVIRONMENT"] == "rehearsal",
        "演練 override 必須蓋過正式環境的 on／production",
    )
    require(
        services["app"]["environment"]["INSPECTFLOW_ALLOWED_ORIGINS"] == "",
        "額外允許來源預設必須為空。",
    )
    with_origins = render_config(
        ("compose.yaml",),
        {**env, "INSPECTFLOW_ALLOWED_ORIGINS": "https://admin.example.com"},
    )
    require(
        with_origins["services"]["app"]["environment"][
            "INSPECTFLOW_ALLOWED_ORIGINS"
        ]
        == "https://admin.example.com",
        "額外允許來源必須傳入 app。",
    )
    require(
        {"migrate", "initialize", "app"} <= set(services),
        "Compose 必須包含 migrate、initialize、app services。",
    )
    require(
        services["migrate"]["command"] == ["alembic", "upgrade", "head"],
        "migrate service 必須套用 Alembic head。",
    )
    require(
        services["initialize"]["depends_on"]["migrate"]["condition"]
        == "service_completed_successfully",
        "initialize 必須等待 migration 成功。",
    )
    require(
        services["app"]["depends_on"]["initialize"]["condition"]
        == "service_completed_successfully",
        "app 必須等待初始化成功。",
    )
    require(
        services["app"].get("healthcheck", {}).get("test"),
        "app 必須定義 healthcheck。",
    )
    require(
        services["app"].get("restart") == "unless-stopped",
        "app restart policy 必須是 unless-stopped。",
    )
    for service_name, service in services.items():
        require(
            service.get("read_only") is True,
            f"{service_name} 必須使用唯讀根檔案系統。",
        )
        require(
            "ALL" in service.get("cap_drop", []),
            f"{service_name} 必須移除 Linux capabilities。",
        )
        require(
            "no-new-privileges:true" in service.get("security_opt", []),
            f"{service_name} 必須停用 privilege escalation。",
        )
        require(
            any(
                value.startswith("/tmp:") for value in service.get("tmpfs", [])
            ),
            f"{service_name} 必須以 tmpfs 提供暫存目錄。",
        )
        expected_size = "512m" if service_name == "app" else "16m"
        require(
            any(
                value.startswith("/tmp:")
                and f"size={expected_size}"
                in value.split(":", 1)[1].split(",")
                for value in service.get("tmpfs", [])
            ),
            f"{service_name} 的 /tmp 容量必須為 {expected_size}。",
        )
        targets = {target for _, _, target in volume_targets(service)}
        allowed_targets = {"/data"}
        if service_name == "app":
            allowed_targets.update({"/uploads", "/config"})
        require(
            targets == allowed_targets,
            f"{service_name} 的持久 volume 只能掛載到資料路徑。",
        )
    check_env_example()
    default_config_dir = str(ROOT / "config")
    check_mail_environment(services)
    check_support_attempt_environment(services)
    attempt_key = "INSPECTFLOW_SUPPORT_ATTEMPT_PER_HOUR"
    for value in ("", "59"):
        configured = render_config(
            ("compose.yaml",), {**env, attempt_key: value}
        )["services"]["app"]["environment"]
        require(configured[attempt_key] == value, "嘗試額度未正確傳入 app")
    missing_attempt = copy.deepcopy(services)
    missing_attempt["app"]["environment"].pop(attempt_key)
    try:
        check_support_attempt_environment(missing_attempt)
    except ValueError:
        pass
    else:
        raise ValueError("配額負向探針未攔下缺少設定")
    broken_mail = copy.deepcopy(services)
    broken_mail["app"]["environment"].pop("INSPECTFLOW_SMTP_TLS_MODE")
    try:
        check_mail_environment(broken_mail)
    except ValueError:
        pass
    else:
        raise ValueError("郵件負向探針未攔下缺少 TLS 設定")
    check_config_mount(services, default_config_dir)
    check_config_mount_negative_cases(services, default_config_dir)
    require(
        default.get("volumes", {}).keys()
        >= {"inspectflow-data", "inspectflow-uploads"},
        "預設必須宣告資料庫與上傳具名 volumes。",
    )
    require(
        ("volume", "inspectflow-data", "/data")
        in volume_targets(services["migrate"])
        and ("volume", "inspectflow-data", "/data")
        in volume_targets(services["initialize"])
        and ("volume", "inspectflow-data", "/data")
        in volume_targets(services["app"])
        and ("volume", "inspectflow-uploads", "/uploads")
        in volume_targets(services["app"]),
        "預設 named volumes 必須掛載到 migration、初始化及 app 服務。",
    )
    port = services["app"]["ports"][0]
    require(
        port["published"] == "8080"
        and port["target"] == 8000
        and port["host_ip"] == "127.0.0.1",
        "預設 port/address 必須是 127.0.0.1:8080->8000。",
    )

    bind_env = env.copy()
    bind_env.update(
        {
            "INSPECTFLOW_DATA_DIR": "/tmp/inspectflow-compose-check/data",
            "INSPECTFLOW_UPLOADS_DIR": (
                "/tmp/inspectflow-compose-check/uploads"
            ),
            "INSPECTFLOW_HOST_PORT": "18707",
            "INSPECTFLOW_BIND_ADDRESS": "127.0.0.1",
            "INSPECTFLOW_CONFIG_DIR": "/tmp/inspectflow-compose-check/config",
            "INSPECTFLOW_CONFIG_SELINUX": ",z",
        }
    )
    bind = render_config(("compose.yaml",), bind_env)
    bind_services = bind["services"]
    check_config_mount(bind_services, bind_env["INSPECTFLOW_CONFIG_DIR"])
    require(
        config_mounts(bind_services["app"])[0].get("bind", {}).get("selinux")
        == "z",
        "INSPECTFLOW_CONFIG_SELINUX 必須套用到 /config 掛載。",
    )
    require(
        all(
            "selinux" not in mount.get("bind", {})
            for mount in bind_services["app"]["volumes"]
            if mount["target"] != "/config"
        ),
        "設定目錄的 SELinux 變數不得影響資料目錄掛載。",
    )
    for service_name in ("migrate", "initialize", "app"):
        require(
            ("bind", bind_env["INSPECTFLOW_DATA_DIR"], "/data")
            in volume_targets(bind_services[service_name]),
            f"{service_name} 必須使用設定的資料 bind mount。",
        )
    require(
        (
            "bind",
            bind_env["INSPECTFLOW_UPLOADS_DIR"],
            "/uploads",
        )
        in volume_targets(bind_services["app"]),
        "app 必須使用設定的 uploads bind mount。",
    )
    bind_port = bind_services["app"]["ports"][0]
    require(
        bind_port["published"] == "18707"
        and bind_port["target"] == 8000
        and bind_port["host_ip"] == "127.0.0.1",
        "bind 設定 必須保留可設定的 host address 與 port。",
    )
    require(default["name"] == "inspectflow", "專案名稱必須固定。")
    for name in ("inspectflow-data", "inspectflow-uploads"):
        require(
            default["volumes"][name]["name"] == name, "volume 名稱須固定。"
        )
    require(
        "INSPECTFLOW_COOKIE_SECURE" not in services["app"]["environment"],
        "不得提供關閉 Secure cookie 的設定。",
    )
    require(
        all(
            s["logging"]["options"]["max-size"] == "10m"
            for s in services.values()
        ),
        "全部服務必須限制 log 大小。",
    )
    require(
        "env_file" not in services["app"],
        "不得把整份 .env 轉送容器。",
    )
    print("Compose config checks passed (no Docker daemon contacted).")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (
        KeyError,
        OSError,
        subprocess.CalledProcessError,
        ValueError,
    ) as exc:
        print(f"Compose config check failed: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc
