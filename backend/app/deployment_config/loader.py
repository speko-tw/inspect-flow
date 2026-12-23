"""部署設定檔的載入、驗證與降級（SUP-R28～R32）。

啟動與部署前檢查指令共用 :func:`evaluate_deployment_config`，所以
兩邊對同一份檔案的判斷一定一致（SUP-R30、R38）。純顯示資料出錯時
不拒絕啟動：整檔無效就退回通用模式，欄位或窗口無效就只丟掉那一
項（SUP-R31）。伺服器日誌只印欄位路徑與原因、不印值，因為值可能
是個資。
"""

import difflib
import hashlib
import logging
import os
import re
import sys
import tomllib
import traceback
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ValidationError

from app.deployment_config.models import (
    MAX_CONTACTS,
    Branding,
    DeploymentConfig,
    Identity,
    PublicAuth,
    PublicBranding,
    PublicContact,
    PublicDeploymentProfile,
    PublicIdentity,
    PublicLogo,
    PublicLogoImage,
    PublicSupport,
    SupportContact,
)
from app.mail.settings import get_mail_settings
from app.services.logo_images import LogoImageError, normalize_logo_image

ENV_VAR = "INSPECTFLOW_DEPLOYMENT_CONFIG"
# 目前版本與前一版都能載入（SUP-R29）；v1 之前沒有舊版。
CURRENT_SCHEMA_VERSION = 1
SUPPORTED_SCHEMA_VERSIONS = frozenset(
    range(max(1, CURRENT_SCHEMA_VERSION - 1), CURRENT_SCHEMA_VERSION + 1)
)
_TOP_LEVEL_KEYS = ("schema_version", "identity", "branding", "support")
_SUPPORT_KEYS = ("contacts",)
# SUP-R34 的數值上限（規格設計，非負責人裁定）。
LOGO_MAX_BYTES = 1024 * 1024
LOGO_MAX_PIXELS = 4_000_000
LOGO_MAX_EDGE = 800
LOGO_MAX_OUTPUT_BYTES = 512 * 1024
# 最長邊低於此值時，高解析螢幕上會模糊，只給警告。
LOGO_LOW_RESOLUTION_EDGE = 200
_LOGO_FORMAT_HINT = "請用影像軟體另存成 PNG（建議寬度 400 像素以上）"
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
class DeploymentLogo:
    """啟動時重編好的 Logo（PNG 位元組放記憶體，執行期不再讀磁碟）。

    `version` 是重編後位元組的 SHA-256 前 12 碼：各主題圖互不牽連，
    只換深色圖時淺色版的 `version` 不變（SUP-R34）。
    """

    png: bytes
    version: str
    width: int
    height: int


@dataclass(frozen=True)
class LoadedDeployment:
    """啟動時算好、放在記憶體裡的部署設定（執行期間不再讀磁碟）。

    `config` 是內部物件，不得直接序列化；對外只透過 `profile`。
    """

    config: DeploymentConfig
    profile: PublicDeploymentProfile
    source: Path | None
    issues: tuple[Issue, ...] = ()
    # 鍵為 "light"、"dark"；沒有該 Logo 就沒有該鍵。
    logos: Mapping[str, DeploymentLogo] = field(default_factory=dict)
    # 檔案有效且已套用（通用模式為 False）。
    applied: bool = False
    skipped: int = 0

    @property
    def errors(self) -> tuple[Issue, ...]:
        return tuple(i for i in self.issues if i.level == "error")

    @property
    def warnings(self) -> tuple[Issue, ...]:
        return tuple(i for i in self.issues if i.level == "warning")


def build_public_profile(
    config: DeploymentConfig,
    logos: Mapping[str, DeploymentLogo] | None = None,
) -> PublicDeploymentProfile:
    """逐欄位組出公開 profile（SUP-R33）。

    刻意不對 `config` 做 `model_dump`：設定模型日後新增的欄位，
    必須在這裡明確加入才會公開。
    """
    logos = logos or {}
    logo = None
    if "light" in logos:
        dark = logos.get("dark")
        logo = PublicLogo(
            alt=config.branding.logo_alt or config.identity.display_name,
            light=_public_image(logos["light"]),
            dark=_public_image(dark) if dark else None,
        )
    mail = get_mail_settings()
    return PublicDeploymentProfile(
        auth=PublicAuth(
            password_reset_enabled=mail.mode != "off",
            mail_simulated=mail.mode == "dry-run",
            # 只在 dry-run 且有環境標籤時提示（SUP-R33）。
            mail_delivery_notice=(
                "此環境不會寄出實際郵件"
                if mail.mode == "dry-run" and config.identity.environment_label
                else None
            ),
        ),
        identity=PublicIdentity(
            display_name=config.identity.display_name,
            environment_label=config.identity.environment_label,
        ),
        branding=PublicBranding(logo=logo),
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


def _public_image(logo: DeploymentLogo) -> PublicLogoImage:
    return PublicLogoImage(
        version=logo.version, width=logo.width, height=logo.height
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
) -> list[SupportContact]:
    raw = support.get("contacts")
    if raw is None:
        return []
    if not isinstance(raw, list) or not all(isinstance(c, dict) for c in raw):
        issues.append(
            Issue(
                "error",
                "support.contacts",
                "必須寫成 [[support.contacts]]（每位窗口一個區段），已忽略",
            )
        )
        return []
    contacts: list[SupportContact] = []
    for index, item in enumerate(raw):
        path = f"support.contacts[{index}]"
        # 以「有效」筆數計上限：壞掉的筆數不佔名額（SUP-R30）。
        if len(contacts) >= MAX_CONTACTS:
            issues.append(
                Issue(
                    "error",
                    path,
                    f"窗口最多 {MAX_CONTACTS} 筆，這一筆已略過",
                )
            )
            continue
        issues.extend(
            _unknown_keys(item, tuple(SupportContact.model_fields), f"{path}.")
        )
        try:
            contacts.append(SupportContact.model_validate(item))
        except ValidationError as exc:
            issues.extend(_validation_issues(exc, path))
    return contacts


def _count_skipped(issues: list[Issue]) -> int:
    """丟棄的資料單位數：每個 ERROR 的欄位或整區段算一個，同一位窗口
    的多個錯誤只算一位。健康檢查看「略過 0」，所以整區段被忽略與窗口
    形狀錯誤也要算進來。"""
    units = set()
    for issue in issues:
        if issue.level != "error":
            continue
        contact = re.match(r"support\.contacts\[\d+\]", issue.path)
        units.add(contact.group() if contact else issue.path)
    return len(units)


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


_LOGO_ERROR_REASONS = {
    "too_long": "檔案是空的或超過 1 MiB",
    "unreadable": "不是有效的 PNG、WebP 或 JPEG 影像（不接受 SVG 與其他格式）",
    "too_many_pixels": "像素超過 4,000,000（例如 2000×2000）",
    "animated": "不接受動圖，請提供單張靜態圖片",
    "processed_too_large": "處理後仍超過 512 KiB，請縮小尺寸或簡化圖案",
}


def _listing(directory: Path) -> list[str] | None:
    """設定資料夾的檔名清單；讀不到就回 None（改由後面的讀檔報錯）。"""
    try:
        return [entry.name for entry in directory.iterdir()]
    except OSError:
        return None


def _case_hint(names: list[str] | None, filename: str) -> str | None:
    """檔名大小寫打錯是最常見的失誤；列出同名但大小寫不同的檔案。"""
    for name in names or []:
        if name != filename and name.lower() == filename.lower():
            return f"找不到 `{filename}`，但有 `{name}`，檔名大小寫要完全相同"
    return None


def _load_logo(
    directory: Path, field_path: str, filename: str
) -> tuple[DeploymentLogo | None, list[Issue]]:
    """讀檔、驗證並重編一張 Logo；任何失敗只代表「沒有這張 Logo」。

    檔名已由欄位驗證限制字元；這裡再確認解析後仍在設定目錄內，防止
    `..` 與符號連結逃逸（SUP-R34）。只回報欄位路徑與原因，不含檔案
    內容。
    """

    def fail(reason: str, hint: str | None = None) -> tuple[None, list[Issue]]:
        return None, [Issue("error", field_path, reason, hint)]

    # 部署端是區分大小寫的 Linux；在 macOS 等不分大小寫的檔案系統上
    # 也要照同樣規則判定，所以先以資料夾清單核對「完全相同」的檔名。
    names = _listing(directory)
    try:
        resolved = (directory / filename).resolve()
        inside = resolved.is_relative_to(directory.resolve())
        exists = (
            inside
            and (names is None or filename in names)
            and resolved.exists()
        )
        is_file = exists and resolved.is_file()
        content = b""
        if is_file:
            with resolved.open("rb") as handle:
                content = handle.read(LOGO_MAX_BYTES + 1)
    except PermissionError:
        return fail("無法讀取，權限不足", _PERMISSION_HINT)
    except (OSError, RuntimeError):
        return fail("無法讀取這個檔案")
    if not inside:
        return fail("檔案不在設定資料夾內，不可用 .. 或指向資料夾外的連結")
    if not exists:
        return fail("找不到檔案", _case_hint(names, filename))
    if not is_file:
        return fail("不是檔案")
    svg_hint = ("不接受 SVG", "請轉成 PNG、WebP 或 JPEG 再使用")
    if filename.lower().endswith(".svg"):
        return fail(*svg_hint)
    try:
        image = normalize_logo_image(
            content,
            max_bytes=LOGO_MAX_BYTES,
            max_pixels=LOGO_MAX_PIXELS,
            max_edge=LOGO_MAX_EDGE,
            max_output_bytes=LOGO_MAX_OUTPUT_BYTES,
        )
    except LogoImageError as exc:
        # 內容像 SVG 才改說 SVG；只在解碼失敗後判斷，避免含該字樣
        # metadata 的正常 PNG 被誤判。
        if exc.code == "unreadable" and b"<svg" in content[:2048].lower():
            return fail(*svg_hint)
        return fail(
            _LOGO_ERROR_REASONS.get(exc.code, "不合格"), _LOGO_FORMAT_HINT
        )
    except Exception as exc:
        # Pillow 對損壞的 EXIF 或 chunk 可能丟 SyntaxError 等非預期例外；
        # 啟動不得因此失敗（SUP-R31、R32）。只記型別名，不帶 str(exc)，
        # 因為訊息可能夾帶檔案內容。共用函式的行為不變（DOM-R81）。
        return fail(
            f"無法解碼這張影像（{type(exc).__name__}）", _LOGO_FORMAT_HINT
        )
    logo = DeploymentLogo(
        png=image.png,
        version=hashlib.sha256(image.png).hexdigest()[:12],
        width=image.width,
        height=image.height,
    )
    issues: list[Issue] = []
    if max(image.width, image.height) < LOGO_LOW_RESOLUTION_EDGE:
        issues.append(
            Issue(
                "warning",
                field_path,
                f"解析度偏低（{image.width}×{image.height}），"
                "在高解析螢幕上可能模糊",
                _LOGO_FORMAT_HINT,
            )
        )
    return logo, issues


def _load_logos(
    directory: Path, branding: Branding
) -> tuple[dict[str, DeploymentLogo], list[Issue]]:
    """載入淺色與深色 Logo。只有深色版沒有淺色版時忽略並警告。"""
    logos: dict[str, DeploymentLogo] = {}
    issues: list[Issue] = []
    for variant, field_name, filename in (
        ("light", "logo", branding.logo),
        ("dark", "logo_dark", branding.logo_dark),
    ):
        if filename is None:
            continue
        logo, found = _load_logo(directory, f"branding.{field_name}", filename)
        issues.extend(found)
        if logo is not None:
            logos[variant] = logo
    if "dark" in logos and "light" not in logos:
        del logos["dark"]
        issues.append(
            Issue(
                "warning",
                "branding.logo_dark",
                "沒有可用的 logo（淺色版），深色版已忽略",
                "深色版要搭配 branding.logo 一起使用",
            )
        )
    return logos, issues


def evaluate_deployment_config(path: Path | None) -> LoadedDeployment:
    """讀取並驗證設定檔，回傳結果與所有問題；不寫日誌、不拋例外。

    `path` 為 None 代表未設定環境變數（通用模式）。各步驟已各自處理
    預期的錯誤；這裡是最後一道保險：任何漏網的例外都退回通用模式並
    記 ERROR（型別名加最內層 frame 的檔名:行號與函式名，不含例外訊息，
    因為訊息可能夾帶設定內容），絕不讓顯示用設定拖垮啟動（SUP-R31）。
    """
    try:
        return _evaluate(path)
    except Exception as exc:
        return _generic(
            path,
            [
                Issue(
                    "error",
                    str(path),
                    f"載入時發生非預期的錯誤（{type(exc).__name__}，"
                    f"{_innermost_frame(exc)}），已改用通用模式",
                )
            ],
        )


def _innermost_frame(exc: BaseException) -> str:
    """例外最內層 frame 的「檔名:行號 函式名」，供除錯定位；不含訊息。"""
    frames = traceback.extract_tb(exc.__traceback__)
    if not frames:
        return "位置不明"
    last = frames[-1]
    return f"{Path(last.filename).name}:{last.lineno} {last.name}"


def _evaluate(path: Path | None) -> LoadedDeployment:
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
                "文字（含電話，尤其是 0 開頭的號碼）都要用雙引號包起來，"
                '例如 phone = "0212345678"',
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
    contacts = _contacts(support_raw, issues)

    config = DeploymentConfig(
        schema_version=version,
        identity=Identity(**identity_values),
        branding=Branding(**branding_values),
        contacts=tuple(contacts),
    )
    logos, logo_issues = _load_logos(path.parent, config.branding)
    issues.extend(logo_issues)
    return LoadedDeployment(
        config=config,
        profile=build_public_profile(config, logos),
        source=path,
        issues=tuple(issues),
        logos=logos,
        applied=True,
        skipped=_count_skipped(issues),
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
