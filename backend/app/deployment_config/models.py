"""部署設定檔的欄位模型與公開回應模型（SUP-R29、R30、R33）。

兩組模型刻意分開：`Identity`、`Branding`、`SupportContact` 描述
「檔案裡可以寫什麼」；`Public*` 描述「沒登入的人能看到什麼」。
公開模型只收明確列出的欄位，設定模型日後新增欄位預設不公開
（API-R16）。
"""

import re
from typing import Annotated, Self

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    model_validator,
)

# 範本檔頭與部署文件寫明「所有內容視為公開」；這裡只管形式驗證。
_CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f-\x9f  ]")
_FILENAME = re.compile(r"[A-Za-z0-9._-]{1,64}")
_SITE_CODE = re.compile(r"[A-Za-z0-9._-]+")
_TEL = re.compile(r"[+0-9,]+")
# 刻意簡單：不新增 email-validator 相依（SUP-R30）。
_EMAIL = re.compile(r"[^@\s,;<>()\[\]\\\"]+@[^@\s,;<>()\[\]\\\"]+\.[^@\s.]+")

MAX_CONTACTS = 10
LOGO_FILENAME_PATTERN = _FILENAME


def _text(max_length: int, pattern: re.Pattern[str] | None = None):
    """建立純文字欄位的驗證函式。

    空白字串視為未填（選填欄位可寫 `""` 表示留空）；必填欄位由
    模型的型別強制，所以空白會因為變成 None 而被拒絕。
    """

    def check(value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not value:
            return None
        if _CONTROL_CHARS.search(value):
            raise ValueError("不可包含控制字元或換行")
        if len(value) > max_length:
            raise ValueError(f"超過 {max_length} 字的上限")
        if pattern is not None and not pattern.fullmatch(value):
            raise ValueError("含有不允許的字元")
        return value

    return check


def _email(value: str | None) -> str | None:
    value = _text(254)(value)
    if value is not None and not _EMAIL.fullmatch(value):
        raise ValueError("不是有效的 email 格式")
    return value


def _tel(value: str | None) -> str | None:
    value = _text(24)(value)
    if value is not None and not _TEL.fullmatch(value):
        raise ValueError("只能包含 +、數字 0-9 與逗號")
    return value


def _site_code(value: str | None) -> str | None:
    value = _text(32)(value)
    if value is not None and not _SITE_CODE.fullmatch(value):
        raise ValueError("只能包含英數字、點、底線與連字號")
    return value


def _filename(value: str | None) -> str | None:
    value = _text(64)(value)
    if value is not None and not _FILENAME.fullmatch(value):
        raise ValueError("檔名只能包含英數字、點、底線與連字號")
    return value


# pyright 不接受在型別位置呼叫函式，所以逐一宣告別名。
Text20 = Annotated[str | None, AfterValidator(_text(20))]
Text30 = Annotated[str | None, AfterValidator(_text(30))]
Text40 = Annotated[str | None, AfterValidator(_text(40))]
Text80 = Annotated[str | None, AfterValidator(_text(80))]
Text200 = Annotated[str | None, AfterValidator(_text(200))]
SiteCode = Annotated[str | None, AfterValidator(_site_code)]
Filename = Annotated[str | None, AfterValidator(_filename)]
Tel = Annotated[str | None, AfterValidator(_tel)]
Email = Annotated[str | None, AfterValidator(_email)]


class _ConfigModel(BaseModel):
    """strict 讓 `phone = 123` 這類沒加引號的值被拒絕，而不是悄悄轉型。"""

    model_config = ConfigDict(strict=True, extra="ignore", frozen=True)


class Identity(_ConfigModel):
    """`[identity]`：使用單位名稱與環境標籤（SUP-R18、R19）。

    `site_code` 第一批只解析驗證，不進公開 profile（#964 要用時才
    明確加進公開模型）。
    """

    display_name: Text40 = None
    environment_label: Text20 = None
    site_code: SiteCode = None


class Branding(_ConfigModel):
    """`[branding]`：Logo 檔名（只寫檔名）與替代文字。"""

    logo: Filename = None
    logo_dark: Filename = None
    logo_alt: Text80 = None


class SupportContact(_ConfigModel):
    """`[[support.contacts]]` 的一位窗口；整筆合法才會保留。"""

    title: Text40
    name: Text40 = None
    scope: Text80 = None
    phone: Text30 = None
    tel: Tel = None
    email: Email = None
    hours: Text80 = None
    note: Text200 = None

    @model_validator(mode="after")
    def _require_title_and_a_way_to_reach(self) -> Self:
        if self.title is None:
            raise ValueError("title 是必填欄位，不可為空白")
        if self.phone is None and self.email is None:
            raise ValueError("phone 與 email 至少要填一項")
        return self


class DeploymentConfig(BaseModel):
    """通過驗證、可供各處讀取的內部設定。**不得**直接序列化給用戶端。"""

    model_config = ConfigDict(frozen=True)

    schema_version: int = 1
    identity: Identity = Identity()
    branding: Branding = Branding()
    contacts: tuple[SupportContact, ...] = ()


# -- 公開回應模型（SUP-R33）：只列白名單欄位 ---------------------------


class PublicLogoImage(BaseModel):
    """單一主題的 Logo：版本雜湊與寬高；不回網址（子路徑部署會錯）。"""

    version: str
    width: int
    height: int


class PublicLogo(BaseModel):
    """`dark` 為 null 表示沒有深色版。"""

    alt: str | None
    light: PublicLogoImage
    dark: PublicLogoImage | None


class PublicBranding(BaseModel):
    """沒有 Logo 時 `logo` 為 null。"""

    logo: PublicLogo | None


class PublicIdentity(BaseModel):
    """`site_code` 刻意不在這裡。"""

    display_name: str | None
    environment_label: str | None


class PublicContact(BaseModel):
    """窗口的公開欄位；省略的選填欄位為 null，鍵集合固定。"""

    title: str
    name: str | None
    scope: str | None
    phone: str | None
    tel: str | None
    email: str | None
    hours: str | None
    note: str | None


class PublicSupport(BaseModel):
    """通用模式時 `contacts` 為空陣列。"""

    contacts: list[PublicContact]


class PublicAuth(BaseModel):
    """由 PDP-R39 郵件模式衍生的登入頁旗標（SUP-R33）。

    只有布林與固定提示，不含 SMTP、原始模式或任何機密；與帳號是否
    存在無關。
    """

    password_reset_enabled: bool
    # dry-run：郵件只模擬、不會真寄；前端據此在設定頁一進頁就說明，
    # 不必等使用者操作後才知道（與有無環境標籤無關）。
    mail_simulated: bool
    mail_delivery_notice: str | None


class PublicDeploymentProfile(BaseModel):
    """`GET /api/v1/deployment/profile` 的完整回應。"""

    identity: PublicIdentity
    branding: PublicBranding
    support: PublicSupport
    auth: PublicAuth
