"""部署設定檔的載入、驗證與降級（SUP-R28～R32）。

啟動與部署前檢查指令共用 :func:`evaluate_deployment_config`，所以
兩邊對同一份檔案的判斷一定一致（SUP-R30、R38）。純顯示資料出錯時
不拒絕啟動：整檔無效就退回通用模式，欄位或窗口無效就只丟掉那一
項（SUP-R31）。伺服器日誌只印欄位路徑與原因、不印值，因為值可能
是個資。
"""

import difflib
import logging
import os
import re
import sys
import tomllib
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ValidationError

from app.deployment_config.models import (
    MAX_CONTACTS,
    Branding,
    DeploymentConfig,
    Identity,
    PublicBranding,
    PublicContact,
    PublicDeploymentProfile,
    PublicIdentity,
    PublicSupport,
    SupportContact,
)

ENV_VAR = "INSPECTFLOW_DEPLOYMENT_CONFIG"
# 目前版本與前一版都能載入（SUP-R29）；v1 之前沒有舊版。
CURRENT_SCHEMA_VERSION = 1
SUPPORTED_SCHEMA_VERSIONS = frozenset(
    range(max(1, CURRENT_SCHEMA_VERSION - 1), CURRENT_SCHEMA_VERSION + 1)
)
_TOP_LEVEL_KEYS = ("schema_version", "identity", "branding", "support")
_SUPPORT_KEYS = ("contacts",)
_PERMISSION_HINT = (
    "請確認設定檔權限為 644、所在目錄為 755，容器內的服務帳號才讀得到"
)

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)
if not logger.handlers:
    # uvicorn 不設定 root logger，不加 handler 的話 INFO 摘要會消失。
    _handler = logging.StreamHandler(sys.stderr)
    _handler.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(_handler)


@dataclass(frozen=True)
class Issue:
    """一項檢查結果。`hint` 只給部署前檢查指令顯示，不寫進伺服器日誌。"""

    level: Literal["error", "warning"]
    path: str
    reason: str
    hint: str | None = None


@dataclass(frozen=True)
class LoadedDeployment:
    """啟動時算好、放在記憶體裡的部署設定（執行期間不再讀磁碟）。

    `config` 是內部物件，不得直接序列化；對外只透過 `profile`。
    """

    config: DeploymentConfig
    profile: PublicDeploymentProfile
    source: Path | None
    issues: tuple[Issue, ...] = ()
    # 檔案有效且已套用（通用模式為 False）。
    applied: bool = False
    skipped: int = 0

    @property
    def errors(self) -> tuple[Issue, ...]:
        return tuple(i for i in self.issues if i.level == "error")

    @property
    def warnings(self) -> tuple[Issue, ...]:
        return tuple(i for i in self.issues if i.level == "warning")


def build_public_profile(config: DeploymentConfig) -> PublicDeploymentProfile:
    """逐欄位組出公開 profile（SUP-R33）。

    刻意不對 `config` 做 `model_dump`：設定模型日後新增的欄位，
    必須在這裡明確加入才會公開。
    """
    return PublicDeploymentProfile(
        identity=PublicIdentity(
            display_name=config.identity.display_name,
            environment_label=config.identity.environment_label,
        ),
        branding=PublicBranding(logo=None),
        support=PublicSupport(
            contacts=[
                PublicContact(
                    title=contact.title or "",
                    name=contact.name,
                    scope=contact.scope,
                    phone=contact.phone,
                    tel=contact.tel,
                    email=contact.email,
                    hours=contact.hours,
                    note=contact.note,
                )
                for contact in config.contacts
            ]
        ),
    )


def _generic(
    source: Path | None, issues: list[Issue], skipped: int = 0
) -> LoadedDeployment:
    """通用模式：空設定。空檔、沒有檔與未設定三者等價（SUP-R32）。"""
    config = DeploymentConfig()
    return LoadedDeployment(
        config=config,
        profile=build_public_profile(config),
        source=source,
        issues=tuple(issues),
        applied=False,
        skipped=skipped,
    )


def _suggest(key: str, known: tuple[str, ...], prefix: str) -> str | None:
    """拼字與大小寫提示；只比對欄位名稱，不碰欄位值。"""
    lowered = {name.lower(): name for name in known}
    match = difflib.get_close_matches(key.lower(), list(lowered), n=1)
    if not match:
        return None
    suggestion = lowered[match[0]]
    path = f"{prefix}{suggestion}"
    if key.lower() == suggestion.lower():
        return f"欄位名稱要全部小寫，是否要寫 `{path}`？"
    return f"是否要寫 `{path}`？"


def _unknown_keys(
    data: Mapping[str, Any], known: tuple[str, ...], prefix: str
) -> list[Issue]:
    """未知欄位只警告並忽略（SUP-R31）；舊映像讀新檔也靠這條相容。"""
    return [
        Issue(
            "warning",
            f"{prefix}{key}",
            "未知欄位，已忽略",
            _suggest(key, known, prefix),
        )
        for key in data
        if key not in known
    ]


# pydantic 內建訊息偶爾帶有輸入值；改用固定說法，避免值進入日誌。
_TYPE_REASONS = {
    "string_type": "必須是文字，請用雙引號包起來",
    "missing": "缺少必填欄位",
}


def _reason(error: Mapping[str, Any]) -> str:
    kind = str(error["type"])
    if kind in _TYPE_REASONS:
        return _TYPE_REASONS[kind]
    if kind == "value_error":
        return str(error["msg"]).removeprefix("Value error, ")
    return "格式不正確"


def _validation_issues(exc: ValidationError, base: str) -> list[Issue]:
    """把 pydantic 錯誤轉成「欄位路徑加原因」，不帶輸入值。"""
    issues = []
    for error in exc.errors():
        location = ".".join(str(part) for part in error["loc"])
        path = f"{base}.{location}" if location else base
        issues.append(Issue("error", path, _reason(error)))
    return issues


def _validate_fields(
    model: type[BaseModel], data: Mapping[str, Any], section: str
) -> tuple[dict[str, Any], list[Issue]]:
    """逐欄位驗證：一個欄位不合法只丟掉它，其他欄位照常（SUP-R31）。"""
    values: dict[str, Any] = {}
    issues: list[Issue] = []
    for key, raw in data.items():
        if key not in model.model_fields:
            continue
        try:
            checked = model.model_validate({key: raw})
        except ValidationError as exc:
            issues.extend(_validation_issues(exc, section))
            continue
        value = getattr(checked, key)
        if value is not None:
            values[key] = value
    return values, issues


def _section(
    data: Mapping[str, Any], name: str, issues: list[Issue]
) -> Mapping[str, Any]:
    raw = data.get(name)
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        issues.append(
            Issue(
                "error",
                name,
                f"必須是 [{name}] 區段，已忽略整個區段",
            )
        )
        return {}
    return raw


def _contacts(
    support: Mapping[str, Any], issues: list[Issue]
) -> tuple[list[SupportContact], int]:
    raw = support.get("contacts")
    if raw is None:
        return [], 0
    if not isinstance(raw, list) or not all(isinstance(c, dict) for c in raw):
        issues.append(
            Issue(
                "error",
                "support.contacts",
                "必須寫成 [[support.contacts]]（每位窗口一個區段），已忽略",
            )
        )
        return [], 0
    contacts: list[SupportContact] = []
    skipped = 0
    for index, item in enumerate(raw):
        path = f"support.contacts[{index}]"
        if index >= MAX_CONTACTS:
            issues.append(
                Issue(
                    "error",
                    path,
                    f"窗口最多 {MAX_CONTACTS} 筆，這一筆已略過",
                )
            )
            skipped += 1
            continue
        issues.extend(
            _unknown_keys(item, tuple(SupportContact.model_fields), f"{path}.")
        )
        try:
            contacts.append(SupportContact.model_validate(item))
        except ValidationError as exc:
            issues.extend(_validation_issues(exc, path))
            skipped += 1
    return contacts, skipped


def _toml_position(exc: tomllib.TOMLDecodeError) -> str:
    """只取出行號。TOML 錯誤訊息可能夾帶片段內容，所以不照抄。"""
    match = re.search(r"line (\d+)", str(exc))
    return f"（約在第 {match.group(1)} 行）" if match else ""


def _read_text(path: Path, issues: list[Issue]) -> str | None:
    try:
        raw = path.read_bytes()
    except FileNotFoundError:
        issues.append(
            Issue(
                "error",
                str(path),
                "找不到設定檔，已改用通用模式",
                "請確認 INSPECTFLOW_CONFIG_DIR 指到正確的資料夾，"
                "且檔名為 inspectflow.toml",
            )
        )
    except PermissionError:
        issues.append(
            Issue(
                "error",
                str(path),
                "無法讀取，權限不足，已改用通用模式",
                _PERMISSION_HINT,
            )
        )
    except OSError as exc:
        issues.append(
            Issue(
                "error",
                str(path),
                f"無法讀取（{type(exc).__name__}），已改用通用模式",
            )
        )
    else:
        try:
            # utf-8-sig 吃掉 Windows 編輯器存檔時加的 BOM（SUP-R28）。
            return raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            issues.append(
                Issue(
                    "error",
                    str(path),
                    "不是 UTF-8 編碼，已改用通用模式",
                    "請用 UTF-8 重新儲存",
                )
            )
    return None


def evaluate_deployment_config(path: Path | None) -> LoadedDeployment:
    """讀取並驗證設定檔，回傳結果與所有問題；不寫日誌、不拋例外。

    `path` 為 None 代表未設定環境變數（通用模式）。
    """
    if path is None:
        return _generic(None, [])
    issues: list[Issue] = []
    text = _read_text(path, issues)
    if text is None:
        return _generic(path, issues)
    try:
        data = tomllib.loads(text)
    except tomllib.TOMLDecodeError as exc:
        issues.append(
            Issue(
                "error",
                str(path),
                f"不是合法的 TOML{_toml_position(exc)}，已改用通用模式",
                '文字都要用雙引號包起來，例如 title = "系統管理組"',
            )
        )
        return _generic(path, issues)

    version = data.get("schema_version")
    if "schema_version" not in data:
        issues.append(Issue("error", "schema_version", "缺少，已改用通用模式"))
        return _generic(path, issues)
    if isinstance(version, bool) or not isinstance(version, int):
        issues.append(
            Issue("error", "schema_version", "必須是整數，已改用通用模式")
        )
        return _generic(path, issues)
    if version not in SUPPORTED_SCHEMA_VERSIONS:
        issues.append(
            Issue(
                "error",
                "schema_version",
                f"此映像不支援這個版本（支援 {CURRENT_SCHEMA_VERSION}），"
                "已改用通用模式",
                "請使用與映像相同版本的範例檔，或升級映像",
            )
        )
        return _generic(path, issues)

    issues.extend(_unknown_keys(data, _TOP_LEVEL_KEYS, ""))
    identity_raw = _section(data, "identity", issues)
    branding_raw = _section(data, "branding", issues)
    support_raw = _section(data, "support", issues)
    issues.extend(
        _unknown_keys(identity_raw, tuple(Identity.model_fields), "identity.")
    )
    issues.extend(
        _unknown_keys(branding_raw, tuple(Branding.model_fields), "branding.")
    )
    issues.extend(_unknown_keys(support_raw, _SUPPORT_KEYS, "support."))

    identity_values, identity_issues = _validate_fields(
        Identity, identity_raw, "identity"
    )
    branding_values, branding_issues = _validate_fields(
        Branding, branding_raw, "branding"
    )
    issues.extend(identity_issues)
    issues.extend(branding_issues)
    contacts, skipped_contacts = _contacts(support_raw, issues)

    config = DeploymentConfig(
        schema_version=version,
        identity=Identity(**identity_values),
        branding=Branding(**branding_values),
        contacts=tuple(contacts),
    )
    dropped = len(identity_issues) + len(branding_issues) + skipped_contacts
    return LoadedDeployment(
        config=config,
        profile=build_public_profile(config),
        source=path,
        issues=tuple(issues),
        applied=True,
        skipped=dropped,
    )


def log_summary(loaded: LoadedDeployment) -> None:
    """依 SUP-R31 寫日誌：ERROR 與 WARNING 只有路徑與原因，不印值。"""
    for issue in loaded.issues:
        message = f"部署設定檔 {issue.path}：{issue.reason}"
        if issue.level == "error":
            logger.error(message)
        else:
            logger.warning(message)
    if loaded.source is None:
        logger.info("未設定 %s，以通用模式執行", ENV_VAR)
    elif loaded.applied:
        logger.info(
            "部署設定檔已載入（schema %d，%d 位窗口，略過 %d）",
            loaded.config.schema_version,
            len(loaded.config.contacts),
            loaded.skipped,
        )


def load_deployment_config(
    environ: Mapping[str, str] | None = None,
) -> LoadedDeployment:
    """啟動時載入一次；內容有誤只降級，不拒絕啟動（SUP-R31）。"""
    env = os.environ if environ is None else environ
    value = env.get(ENV_VAR, "").strip()
    loaded = evaluate_deployment_config(Path(value) if value else None)
    log_summary(loaded)
    return loaded
