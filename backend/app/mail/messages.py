"""帳號郵件的繁中信件範本（PDP-R42、AUT-R57～R61）。

每封信都有純文字與簡單 HTML 兩版，共用同一份文案；密碼絕不放進
信中，含連結的信只有一個連結，token 放在 URL fragment（AUT-R57）。
"""

from dataclasses import dataclass
from email.message import EmailMessage
from html import escape

from app.mail.settings import MailSettings
from app.mail.transport import FOOTER, new_message

# 含連結的用途 -> 前端公開頁路徑（相對於 PUBLIC_BASE_URL）。
LINK_PATHS = {
    "reset_password": "/reset-password",
    "change_password": "/confirm-password-change",
    "verify_email": "/verify-email",
    "change_email": "/confirm-email-change",
    "invitation": "/accept-invitation",
}
# 不含連結、只通知的用途。
NOTICE_PURPOSES = (
    "email_change_notice",
    "email_changed_notice",
    "email_change_done_notice",
    "password_changed_notice",
)


@dataclass(frozen=True)
class MessageContext:
    """組信所需、已從資料庫取出的純值；不持有 ORM 物件。"""

    purpose: str
    recipient: str
    display_name: str
    username: str
    pending_email: str | None = None
    new_email: str | None = None


def mask_email(value: str | None) -> str:
    """通知信只露出部分信箱，避免通知本身成為洩漏管道。"""
    if not value or "@" not in value:
        return "（未提供）"
    local, domain = value.rsplit("@", 1)
    return f"{local[:1]}***@{domain}"


def link_for(settings: MailSettings, purpose: str, token: str) -> str:
    """連結基底只用部署設定，不用 Host 標頭（PDP-R39）。"""
    return f"{settings.public_base_url}{LINK_PATHS[purpose]}#token={token}"


_SUBJECTS = {
    "reset_password": "InspectFlow 重設密碼",
    "change_password": "InspectFlow 確認變更密碼",
    "verify_email": "InspectFlow 驗證信箱",
    "change_email": "InspectFlow 確認變更登入信箱",
    "invitation": "InspectFlow 帳號邀請",
    "email_change_notice": "InspectFlow 登入信箱變更通知",
    "email_changed_notice": "InspectFlow 登入信箱已變更",
    "email_change_done_notice": "InspectFlow 登入信箱已完成變更",
    "password_changed_notice": "InspectFlow 密碼已變更",
}


def _paragraphs(ctx: MessageContext) -> tuple[list[str], str | None]:
    """回傳（內文段落、連結說明）；連結說明為空代表不含連結。"""
    hello = f"{ctx.display_name} 您好，"
    safety = "本信不含您的密碼；若這不是您本人的操作，請忽略這封信。"
    if ctx.purpose == "reset_password":
        return (
            [
                hello,
                "系統收到重設密碼的申請。請在 30 分鐘內開啟下方連結，"
                "設定新的密碼；連結只能使用一次，重寄後舊連結會失效。",
                safety + "您的密碼不會改變。",
            ],
            "設定新密碼",
        )
    if ctx.purpose == "change_password":
        return (
            [
                hello,
                "系統收到變更密碼的申請。請在 15 分鐘內，於原本登入的"
                "瀏覽器開啟下方連結，設定新的密碼；連結只能使用一次。",
                safety + "在您確認前，密碼不會改變。",
            ],
            "確認並設定新密碼",
        )
    if ctx.purpose == "verify_email":
        return (
            [
                hello,
                f"請在 15 分鐘內開啟下方連結，確認 {ctx.recipient} 是您"
                f"（帳號 {ctx.username}）的信箱。驗證後，系統才會寄出"
                "重設密碼等安全通知。",
                "驗證不會改變您的密碼或權限。若這不是您的操作，請忽略這封信。",
            ],
            "驗證這個信箱",
        )
    if ctx.purpose == "change_email":
        return (
            [
                hello,
                f"帳號 {ctx.username} 申請把登入信箱改為這個地址。請在 15 "
                "分鐘內登入系統，開啟下方連結並輸入目前密碼確認。",
                "確認前，登入與重設密碼仍使用舊信箱。若這不是您的申請，"
                "請忽略這封信。",
            ],
            "確認變更登入信箱",
        )
    if ctx.purpose == "invitation":
        return (
            [
                hello,
                f"管理者已為您建立 InspectFlow 帳號 {ctx.username}。請在 "
                "7 天內開啟下方連結，設定您自己的密碼並啟用帳號；連結只能"
                "使用一次，重寄後舊連結會失效。",
                "設定密碼時會一併確認這個信箱是您的。接受邀請不會改變您"
                "的專案或管理權限。若您不認識這項邀請，請忽略這封信。",
            ],
            "接受邀請並設定密碼",
        )
    if ctx.purpose == "email_change_notice":
        return (
            [
                hello,
                f"帳號 {ctx.username} 收到變更登入信箱的申請，新信箱是 "
                f"{mask_email(ctx.pending_email)}。新信箱確認前，您的登入"
                "與重設密碼仍使用這個信箱。",
                "若這是您的操作，不需要處理；若不是，請儘快聯絡貴公司的"
                "系統管理員，並變更您的密碼。",
            ],
            None,
        )
    if ctx.purpose == "email_changed_notice":
        return (
            [
                hello,
                f"系統管理員已更正帳號 {ctx.username} 的登入信箱，新信箱是 "
                f"{mask_email(ctx.new_email)}。新信箱需要重新驗證，驗證前"
                "不會寄出重設密碼等安全通知。",
                "若您不知道這項變更，請儘快聯絡貴公司的系統管理員。",
            ],
            None,
        )
    if ctx.purpose == "email_change_done_notice":
        return (
            [
                hello,
                f"帳號 {ctx.username} 的登入信箱已由本人確認，改為 "
                f"{mask_email(ctx.new_email)}。這個信箱不再用於登入與"
                "重設密碼，也不會再收到這個帳號的安全通知。",
                "若這不是您的操作，請立刻聯絡貴公司的系統管理員。",
            ],
            None,
        )
    if ctx.purpose == "password_changed_notice":
        return (
            [
                hello,
                f"帳號 {ctx.username} 的密碼剛剛已經變更，其他裝置的登入"
                "狀態已全部登出。",
                "若這不是您的操作，請立刻聯絡貴公司的系統管理員。",
            ],
            None,
        )
    raise ValueError(f"unknown mail purpose: {ctx.purpose}")


def build_message(
    ctx: MessageContext, settings: MailSettings, link: str | None
) -> EmailMessage:
    """純文字與 HTML 共用文案；寄件名稱固定（PDP-R39）。"""
    paragraphs, label = _paragraphs(ctx)
    message = new_message(ctx.recipient, _SUBJECTS[ctx.purpose], settings)
    text_lines = list(paragraphs)
    html = "".join(f"<p>{escape(line)}</p>" for line in paragraphs)
    if link is not None and label is not None:
        text_lines.append(f"{label}：\n{link}")
        html += f'<p><a href="{escape(link)}">{escape(label)}</a></p>'
        html += f"<p>{escape(link)}</p>"
    text_lines.append(FOOTER)
    message.set_content("\n\n".join(text_lines) + "\n", cte="quoted-printable")
    message.add_alternative(
        f"{html}<footer>{FOOTER}</footer>",
        subtype="html",
        cte="quoted-printable",
    )
    return message
